import type { PlasmoMessaging } from "@plasmohq/messaging"

import { isAllowedMessageSender } from "../sender"

const FETCH_TIMEOUT_MS = 60_000
const MAX_REDIRECTS = 5
const MAX_FILE_BYTES = 30 * 1024 * 1024

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ""

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize)
    binary += String.fromCharCode(...chunk)
  }

  return btoa(binary)
}

// Only school-hosted files may be fetched with the user's cookies.
function isAllowedFileUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false
  try {
    const url = new URL(raw)
    return (
      url.protocol === "https:" &&
      (url.hostname === "zju.edu.cn" || url.hostname.endsWith(".zju.edu.cn"))
    )
  } catch {
    return false
  }
}

function isHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === "https:"
  } catch {
    return false
  }
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  signal: AbortSignal
): Promise<Response> {
  let currentUrl = initialUrl

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(currentUrl, {
      credentials: isAllowedFileUrl(currentUrl) ? "include" : "omit",
      redirect: "manual",
      signal
    })

    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.has("location")
    ) {
      const location = response.headers.get("location")!
      const nextUrl = new URL(location, currentUrl).href
      if (!isHttpsUrl(nextUrl)) {
        throw new Error("Redirect target must use HTTPS")
      }
      currentUrl = nextUrl
      continue
    }

    return response
  }

  throw new Error("Too many redirects")
}

async function readLimitedArrayBuffer(
  response: Response,
  maxBytes: number
): Promise<ArrayBuffer> {
  const declaredLength = Number(response.headers.get("content-length"))
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error(`File exceeds maximum allowed size (${maxBytes} bytes)`)
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength > maxBytes) {
      throw new Error(`File exceeds maximum allowed size (${maxBytes} bytes)`)
    }
    return buffer
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new Error(`File exceeds maximum allowed size (${maxBytes} bytes)`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return combined.buffer
}

/**
 * Downloads a school-hosted file for a content script that cannot fetch it directly.
 * Request body: `{ url }`; only course-site URLs are allowed.
 * Responds with `{ dataUri, contentType }`, or `{ error }` if the URL is rejected or the download fails.
 */
const handler: PlasmoMessaging.MessageHandler = async (req, res) => {
  if (!isAllowedMessageSender(req)) {
    res.send({ error: "Unauthorized message sender" })
    return
  }

  const { url } = req.body || {}

  if (!url) {
    res.send({ error: "No URL provided" })
    return
  }

  if (!isAllowedFileUrl(url)) {
    res.send({ error: "URL is not a school-hosted file" })
    return
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)

  try {
    const response = await fetchWithSafeRedirects(url, controller.signal)

    if (!response.ok) {
      res.send({
        error: `Fetch failed: ${response.status} ${response.statusText}`
      })
      return
    }

    const contentType =
      response.headers.get("content-type") || "application/octet-stream"
    const buffer = await readLimitedArrayBuffer(response, MAX_FILE_BYTES)
    const dataUri = `data:${contentType};base64,${arrayBufferToBase64(buffer)}`

    res.send({
      dataUri,
      contentType
    })
  } catch (error) {
    const message =
      error instanceof Error && error.name === "AbortError"
        ? `Background fetch timed out after ${FETCH_TIMEOUT_MS / 1000}s`
        : error instanceof Error
          ? error.message
          : String(error)
    res.send({
      error: `Background fetch failed: ${message}`
    })
  } finally {
    clearTimeout(timeoutId)
  }
}

export default handler
