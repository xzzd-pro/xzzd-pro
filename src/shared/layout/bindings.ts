/** One live registration per layout control, including across page remounts. */
interface Binding {
  owner: HTMLElement
  signal: AbortSignal
  dispose: () => void
  onCleanup: (cleanup: () => void) => void
}

const bindings = new Map<string, Binding>()
const mutationSubscribers = new Set<() => void>()
let observer: MutationObserver | undefined

function ensureObserver(): void {
  if (observer) return
  observer = new MutationObserver(() => {
    for (const current of bindings.values()) {
      if (!current.owner.isConnected) current.dispose()
    }
    for (const subscriber of mutationSubscribers) {
      try {
        subscriber()
      } catch (error) {
        console.error("XZZDPRO: document mutation subscriber failed", error)
      }
    }
  })
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true
  })
}

function maybeDisconnectObserver(): void {
  if (!bindings.size && !mutationSubscribers.size) {
    observer?.disconnect()
    observer = undefined
  }
}

/**
 * Shares the single document-level MutationObserver across layout bindings and
 * transient watchers (such as chatbot suppression) instead of attaching multiple
 * full-subtree observers to `document.documentElement`.
 */
export function subscribeDocumentMutations(callback: () => void): () => void {
  mutationSubscribers.add(callback)
  ensureObserver()
  return () => {
    mutationSubscribers.delete(callback)
    maybeDisconnectObserver()
  }
}

/**
 * Registers a layout control (such as the sidebar toggle) so its listeners are removed when its element leaves the page or is bound again.
 * @param key Name of the control.
 * @param owner Element the listeners belong to.
 * @returns A binding with an abort signal and cleanup hook, or null if this element is already bound.
 */
export function bindLayoutControl(
  key: string,
  owner: HTMLElement
): Binding | null {
  const previous = bindings.get(key)
  if (previous?.owner === owner && !previous.signal.aborted) return null
  previous?.dispose()

  const controller = new AbortController()
  const cleanups: Array<() => void> = []
  const binding: Binding = {
    owner,
    signal: controller.signal,
    onCleanup(cleanup) {
      if (controller.signal.aborted) cleanup()
      else cleanups.push(cleanup)
    },
    dispose() {
      if (controller.signal.aborted) return
      controller.abort()
      bindings.delete(key)
      for (const cleanup of cleanups.splice(0)) {
        try {
          cleanup()
        } catch (error) {
          console.error("XZZDPRO: layout cleanup failed", error)
        }
      }
      maybeDisconnectObserver()
    }
  }
  bindings.set(key, binding)
  ensureObserver()
  return binding
}

window.addEventListener("pagehide", (event) => {
  // A page restored from the back/forward cache keeps its live controls.
  if (!event.persisted) {
    for (const binding of bindings.values()) binding.dispose()
  }
})
