import { subscribeDocumentMutations } from "@/shared/layout/bindings"

/**
 * Removes the course site's floating AI chatbot widget from the page.
 */
export function removeAirChatbot(): void {
  document.querySelectorAll("air-chatbot-app").forEach((element) => {
    element.remove()
  })
}

let activeChatbotTimer: number | undefined
let activeUnsubscribe: (() => void) | null = null

/**
 * Removes the chatbot widget and keeps removing it if the site re-adds it,
 * reusing the single shared document MutationObserver from `bindings.ts`.
 * @param durationMs How long to keep watching, in ms.
 */
export function suppressAirChatbot(durationMs: number = 5000): void {
  removeAirChatbot()

  activeUnsubscribe?.()
  if (activeChatbotTimer !== undefined) {
    window.clearTimeout(activeChatbotTimer)
  }

  activeUnsubscribe = subscribeDocumentMutations(removeAirChatbot)
  activeChatbotTimer = window.setTimeout(() => {
    activeUnsubscribe?.()
    activeUnsubscribe = null
    activeChatbotTimer = undefined
  }, durationMs)
}
