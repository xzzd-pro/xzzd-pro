import type { ProviderConfig } from "../types"
import {
  parseSseStream,
  throwHttpApiError,
  type NativeChatChunk,
  type NativeChatMessage,
  type NativeChatModel
} from "./sse"

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"

function resolveChatCompletionsUrl(baseUrl?: string): string {
  const clean = (baseUrl || DEFAULT_OPENAI_BASE_URL).trim().replace(/\/+$/, "")
  if (clean.endsWith("/chat/completions")) return clean
  return `${clean}/chat/completions`
}

function extractOpenAIText(content: unknown): string {
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part
        if (
          part &&
          typeof part === "object" &&
          typeof (part as any).text === "string"
        ) {
          return (part as any).text
        }
        return ""
      })
      .join("")
  }
  return ""
}

function createOpenAIClient(
  apiKey: string,
  model: string,
  baseUrl?: string
): NativeChatModel {
  const endpoint = resolveChatCompletionsUrl(baseUrl)
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`
  }

  return {
    async *stream(
      messages: NativeChatMessage[],
      options?: { signal?: AbortSignal }
    ): AsyncIterable<NativeChatChunk> {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.7,
          stream: true
        }),
        signal: options?.signal
      })

      if (!response.ok) {
        await throwHttpApiError(response)
      }

      const contentType = response.headers.get("content-type") || ""
      if (contentType.includes("application/json") || !response.body) {
        const payload = await response.json()
        const text = extractOpenAIText(payload?.choices?.[0]?.message?.content)
        if (text) yield { content: text }
        return
      }

      for await (const event of parseSseStream(
        response.body,
        options?.signal
      )) {
        const data = event.data.trim()
        if (!data || data === "[DONE]") {
          if (data === "[DONE]") break
          continue
        }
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
        const delta = parsed?.choices?.[0]?.delta?.content
        const text = extractOpenAIText(delta)
        if (text) {
          yield { content: text }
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
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.7,
          stream: false
        }),
        signal: options?.signal
      })

      if (!response.ok) {
        await throwHttpApiError(response)
      }

      const payload = await response.json()
      return {
        content: extractOpenAIText(payload?.choices?.[0]?.message?.content)
      }
    }
  }
}

/**
 * Creates a native streaming OpenAI chat model.
 */
export function createOpenAIModel(config: ProviderConfig): NativeChatModel {
  if (!config.apiKey) {
    throw new Error("API Key is missing for OpenAI provider")
  }
  if (!config.model || config.model.trim() === "") {
    throw new Error("Model name is missing for OpenAI provider")
  }
  return createOpenAIClient(config.apiKey, config.model, config.baseUrl)
}

/**
 * Creates a native streaming chat model for OpenAI-compatible APIs
 * (OpenRouter, SiliconFlow, Qwen/DashScope, DeepSeek, or custom gateways).
 */
export function createOpenAICompatibleModel(
  config: ProviderConfig
): NativeChatModel {
  if (!config.apiKey) {
    throw new Error("API Key is missing for OpenAI Compatible provider")
  }
  if (!config.model || config.model.trim() === "") {
    throw new Error("Model name is missing for OpenAI Compatible provider")
  }
  if (!config.baseUrl || config.baseUrl.trim() === "") {
    throw new Error("Base URL is required for OpenAI Compatible provider")
  }
  return createOpenAIClient(config.apiKey, config.model, config.baseUrl)
}
