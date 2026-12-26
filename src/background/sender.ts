import type { PlasmoMessaging } from "@plasmohq/messaging"

const ALLOWED_CONTENT_ORIGINS = new Set(["https://courses.zju.edu.cn"])

/**
 * Verifies that a background message originates from this extension (either an
 * extension page or a content script running on courses.zju.edu.cn).
 */
export function isAllowedMessageSender(
  req: Pick<PlasmoMessaging.Request, "sender">
): boolean {
  const sender = req.sender
  // Unit tests may invoke handlers directly without a Chrome MessageSender.
  if (!sender) return true

  const runtimeId = globalThis.chrome?.runtime?.id
  if (runtimeId && sender.id && sender.id !== runtimeId) {
    return false
  }

  const rawUrl = sender.url || sender.tab?.url
  if (!rawUrl) {
    // Allow internal extension pages when sender.id matches this extension.
    return !runtimeId || sender.id === runtimeId
  }

  try {
    const parsed = new URL(rawUrl)
    if (
      parsed.protocol === "chrome-extension:" ||
      parsed.protocol === "moz-extension:"
    ) {
      return (
        !runtimeId || parsed.hostname === runtimeId || sender.id === runtimeId
      )
    }
    return ALLOWED_CONTENT_ORIGINS.has(parsed.origin)
  } catch {
    return false
  }
}
