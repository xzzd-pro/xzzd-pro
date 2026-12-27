/**
 * Shared native Fetch + WHATWG Server-Sent Events (SSE) parser and provider
 * protocol primitives. Replaces `@langchain/*` (~1.5-2 MB) with ~4 KB of pure TS.
 */

export type ChatRole = "system" | "user" | "assistant"

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }

export interface NativeChatMessage {
  role: ChatRole
  content: string | ChatContentPart[]
}

export interface NativeChatChunk {
  content: string
}

export interface NativeChatModel {
  stream(
    messages: NativeChatMessage[],
    options?: { signal?: AbortSignal }
  ): AsyncIterable<NativeChatChunk>
  invoke(
    messages: NativeChatMessage[],
    options?: { signal?: AbortSignal }
  ): Promise<NativeChatChunk>
}

export interface SseEvent {
  event?: string
  data: string
}

/**
 * Parses a WHATWG `ReadableStream<Uint8Array>` containing SSE events, safely
 * handling multi-byte UTF-8 sequences split across chunks, CRLF/LF/CR endings,
 * multi-line `data:` blocks, comments, and `AbortSignal` cancellation.
 */
export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncGenerator<SseEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder("utf-8")
  let buffer = ""
  let currentEvent: string | undefined
  let dataLines: string[] = []

  const flushEvent = (): SseEvent | null => {
    if (dataLines.length === 0) {
      currentEvent = undefined
      return null
    }
    const evt: SseEvent = {
      ...(currentEvent ? { event: currentEvent } : {}),
      data: dataLines.join("\n")
    }
    currentEvent = undefined
    dataLines = []
    return evt
  }

  const processLine = (rawLine: string): SseEvent | null => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine
    if (line === "") {
      return flushEvent()
    }
    if (line.startsWith(":")) {
      return null
    }
    const colonIdx = line.indexOf(":")
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx)
    let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1)
    if (value.startsWith(" ")) value = value.slice(1)

    if (field === "event") {
      currentEvent = value
    } else if (field === "data") {
      dataLines.push(value)
    }
    return null
  }

  const onAbort = () => {
    void reader.cancel().catch(() => {})
  }
  if (signal) {
    if (signal.aborted) {
      onAbort()
      throw new Error("STREAM_ABORTED")
    }
    signal.addEventListener("abort", onAbort, { once: true })
  }

  try {
    while (true) {
      if (signal?.aborted) {
        throw new Error("STREAM_ABORTED")
      }
      const { value, done } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      let newlineIdx = buffer.indexOf("\n")
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx)
        buffer = buffer.slice(newlineIdx + 1)
        const evt = processLine(line)
        if (evt) yield evt
        newlineIdx = buffer.indexOf("\n")
      }
    }

    // Flush any remaining UTF-8 decoder bytes and trailing buffered line.
    buffer += decoder.decode()
    if (buffer.length > 0) {
      const evt = processLine(buffer)
      if (evt) yield evt
    }
    const trailing = flushEvent()
    if (trailing) yield trailing
  } finally {
    if (signal) {
      signal.removeEventListener("abort", onAbort)
    }
    try {
      reader.releaseLock()
    } catch {
      // Ignore release errors when stream is already cancelled.
    }
  }
}

/** Reads an HTTP error body and throws a formatted error compatible with `formatErrorMessage`. */
export async function throwHttpApiError(response: Response): Promise<never> {
  let errorText = ""
  try {
    errorText = await response.text()
  } catch {
    // Ignore body read failure.
  }
  const detail = errorText
    ? `[API_ERROR_INTERCEPTED] ${errorText}`
    : response.statusText || "Request failed"
  throw new Error(`API Error: ${response.status} ${detail}`)
}

/** Extracts MIME type and raw base64 body from a `data:<mime>;base64,<data>` URI. */
export function parseImageDataUri(
  uri: string
): { mimeType: string; base64: string } | null {
  const match = uri.match(/^data:([^;]+);base64,(.+)$/i)
  if (!match) return null
  return { mimeType: match[1], base64: match[2] }
}
