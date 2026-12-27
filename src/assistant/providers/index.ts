import type { Provider, ProviderConfig } from "../types"
import { createAnthropicModel } from "./anthropic"
import { createGoogleModel } from "./google"
import { createOpenAICompatibleModel, createOpenAIModel } from "./openai"
import type { NativeChatModel } from "./sse"

/**
 * Creates the native fetch+SSE chat model for the chosen provider.
 * @param provider Provider id.
 * @param config API key, model and optional base URL.
 * @returns Native streaming chat model.
 * @throws If the provider is unknown or its config is incomplete.
 */
export function createChatModel(
  provider: Provider,
  config: ProviderConfig
): NativeChatModel {
  switch (provider) {
    case "openai":
      return createOpenAIModel(config)
    case "anthropic":
      return createAnthropicModel(config)
    case "google":
      return createGoogleModel(config)
    case "openrouter":
    case "siliconflow":
    case "qwen":
    case "deepseek":
      return createOpenAICompatibleModel(config)
    default:
      throw new Error(`Unsupported provider: ${provider}`)
  }
}

export { createOpenAIModel, createOpenAICompatibleModel } from "./openai"
export { createAnthropicModel } from "./anthropic"
export { createGoogleModel } from "./google"
export type {
  ChatContentPart,
  ChatRole,
  NativeChatChunk,
  NativeChatMessage,
  NativeChatModel
} from "./sse"
