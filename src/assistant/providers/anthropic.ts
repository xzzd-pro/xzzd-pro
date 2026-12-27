import type { ProviderConfig } from "../types"
import {
  parseImageDataUri,
  parseSseStream,
  throwHttpApiError,
  type NativeChatChunk,
  type NativeChatMessage,
  type NativeChatModel
} from "./sse"

const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com"
const ANTHROPIC_VERSION = "2023-06-01"
const DEFAULT_MAX_TOKENS = 4096

function resolveAnthropicMessagesUrl(baseUrl?: string): string {
  const clean = (baseUrl || DEFAULT_ANTHROPIC_BASE_URL)
    .trim()
    .replace(/\/+$/, "")
  if (clean.endsWith("/v1/messages")) return clean
  if (clean.endsWith("/v1")) return `${clean}/messages`
  return `${clean}/v1/messages`
}

function toAnthropicPayload(
  messages: NativeChatMessage[],
  model: string,
  stream: boolean
) {
  const systemParts: string[] = []
  const formattedMessages: Array<{
    role: "user" | "assistant"
    content: string | Array<Record<string, unknown>>
  }> = []

  for (const msg of messages) {
    if (msg.role === "system") {
      if (typeof msg.content === "string") {
        systemParts.push(msg.content)
      } else {
        systemParts.push(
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

    if (typeof msg.content === "string") {
      formattedMessages.push({ role: msg.role, content: msg.content })
      continue
    }

    const blocks: Array<Record<string, unknown>> = []
    for (const part of msg.content) {
      if (part.type === "text") {
        if (part.text) blocks.push({ type: "text", text: part.text })
      } else if (part.type === "image_url") {
        const parsed = parseImageDataUri(part.image_url.url)
        if (parsed) {
          blocks.push({
            type: "image",
            source: {
              type: "base64",
              media_type: parsed.mimeType,
              data: parsed.base64
            }
          })
        }
      }
    }
    if (blocks.length > 0) {
      formattedMessages.push({ role: msg.role, content: blocks })
    }
  }

  return {
    model,
    max_tokens: DEFAULT_MAX_TOKENS,
    temperature: 0.7,
    stream,
    ...(systemParts.length > 0 ? { system: systemParts.join("\n\n") } : {}),
    messages: formattedMessages
  }
}

/**
 * Creates a native streaming Anthropic Messages API model.
 */
export function createAnthropicModel(config: ProviderConfig): NativeChatModel {
  if (!config.apiKey) {
    throw new Error("API Key is missing for Anthropic provider")
  }
  if (!config.model || config.model.trim() === "") {
    throw new Error("Model name is missing for Anthropic provider")
  }

  const endpoint = resolveAnthropicMessagesUrl(config.baseUrl)
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-api-key": config.apiKey,
    "anthropic-version": ANTHROPIC_VERSION,
    "anthropic-dangerous-direct-browser-access": "true"
  }

  return {
    async *stream(
      messages: NativeChatMessage[],
      options?: { signal?: AbortSignal }
    ): AsyncIterable<NativeChatChunk> {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(toAnthropicPayload(messages, config.model, true)),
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
        if (parsed?.type === "error" || parsed?.error) {
          throw new Error(
            `[API_ERROR_INTERCEPTED] ${JSON.stringify(parsed.error || parsed)}`
          )
        }
        if (
          parsed?.type === "content_block_delta" &&
          parsed?.delta?.type === "text_delta" &&
          typeof parsed.delta.text === "string"
        ) {
          yield { content: parsed.delta.text }
        }
      }
    },

    async invoke(
      messages: NativeChatMessage[],
      options?: { signal?: AbortSignal }
    ): Promise<NativeChatChunk> {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(toAnthropicPayload(messages, config.model, false)),
        signal: options?.signal
      })

      if (!response.ok) {
        await throwHttpApiError(response)
      }

      const payload = await response.json()
      const text = Array.isArray(payload?.content)
        ? payload.content
            .filter(
              (block: any) =>
                block?.type === "text" && typeof block.text === "string"
            )
            .map((block: any) => block.text)
            .join("")
        : ""
      return { content: text }
    }
  }
}
