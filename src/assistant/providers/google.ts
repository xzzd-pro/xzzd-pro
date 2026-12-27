import type { ProviderConfig } from "../types"
import {
  parseImageDataUri,
  parseSseStream,
  throwHttpApiError,
  type NativeChatChunk,
  type NativeChatMessage,
  type NativeChatModel
} from "./sse"

const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com"

function resolveGeminiUrl(
  baseUrl: string | undefined,
  model: string,
  apiKey: string,
  stream: boolean
): string {
  const clean = (baseUrl || DEFAULT_GEMINI_BASE_URL)
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/v1beta$/, "")
  const normalizedModel = model.replace(/^models\//, "")
  const action = stream ? "streamGenerateContent" : "generateContent"
  const query = stream
    ? `alt=sse&key=${encodeURIComponent(apiKey)}`
    : `key=${encodeURIComponent(apiKey)}`
  return `${clean}/v1beta/models/${encodeURIComponent(normalizedModel)}:${action}?${query}`
}

function toGeminiPayload(messages: NativeChatMessage[]) {
  const systemTexts: string[] = []
  const contents: Array<{
    role: "user" | "model"
    parts: Array<Record<string, unknown>>
  }> = []

  for (const msg of messages) {
    if (msg.role === "system") {
      if (typeof msg.content === "string") {
        systemTexts.push(msg.content)
      } else {
        systemTexts.push(
          msg.content
            .filter(
              (p): p is { type: "text"; text: string } => p.type === "text"
            )
            .map((p) => p.text)
            .join("\n")
        )
      }
      continue
    }

    const geminiRole = msg.role === "assistant" ? "model" : "user"
    if (typeof msg.content === "string") {
      contents.push({ role: geminiRole, parts: [{ text: msg.content }] })
      continue
    }

    const parts: Array<Record<string, unknown>> = []
    for (const part of msg.content) {
      if (part.type === "text") {
        if (part.text) parts.push({ text: part.text })
      } else if (part.type === "image_url") {
        const parsed = parseImageDataUri(part.image_url.url)
        if (parsed) {
          parts.push({
            inlineData: {
              mimeType: parsed.mimeType,
              data: parsed.base64
            }
          })
        }
      }
    }
    if (parts.length > 0) {
      contents.push({ role: geminiRole, parts })
    }
  }

  return {
    ...(systemTexts.length > 0
      ? {
          systemInstruction: {
            parts: [{ text: systemTexts.join("\n\n") }]
          }
        }
      : {}),
    contents,
    generationConfig: {
      temperature: 0.7
    }
  }
}

function extractGeminiText(payload: any): string {
  const parts = payload?.candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) return ""
  return parts
    .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
    .join("")
}

/**
 * Creates a native streaming Google Gemini API model.
 */
export function createGoogleModel(config: ProviderConfig): NativeChatModel {
  if (!config.apiKey) {
    throw new Error("API Key is missing for Google provider")
  }
  if (!config.model || config.model.trim() === "") {
    throw new Error("Model name is missing for Google provider")
  }

  return {
    async *stream(
      messages: NativeChatMessage[],
      options?: { signal?: AbortSignal }
    ): AsyncIterable<NativeChatChunk> {
      const url = resolveGeminiUrl(
        config.baseUrl,
        config.model,
        config.apiKey,
        true
      )
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toGeminiPayload(messages)),
        signal: options?.signal
      })

      if (!response.ok) {
        await throwHttpApiError(response)
      }

      if (!response.body) return
      for await (const event of parseSseStream(
        response.body,
        options?.signal
      )) {
        const data = event.data.trim()
        if (!data) continue
        let parsed: any
        try {
          parsed = JSON.parse(data)
        } catch {
          continue
        }
        if (parsed?.error) {
          throw new Error(
            `[API_ERROR_INTERCEPTED] ${JSON.stringify({ error: parsed.error })}`
          )
        }
        const text = extractGeminiText(parsed)
        if (text) {
          yield { content: text }
        }
      }
    },

    async invoke(
      messages: NativeChatMessage[],
      options?: { signal?: AbortSignal }
    ): Promise<NativeChatChunk> {
      const url = resolveGeminiUrl(
        config.baseUrl,
        config.model,
        config.apiKey,
        false
      )
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toGeminiPayload(messages)),
        signal: options?.signal
      })

      if (!response.ok) {
        await throwHttpApiError(response)
      }

      const payload = await response.json()
      return { content: extractGeminiText(payload) }
    }
  }
}
