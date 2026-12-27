/**
 * Lightweight performance instrumentation for content scripts.
 * Emits standard User Timing marks (`xzzdpro:<page>:<stage>`) only when running
 * in development or when `localStorage.getItem("xzzdpro:perf") === "1"` is set.
 */

export type PerfStage =
  | "entry"
  | "preferences-ready"
  | "shell-mounted"
  | "first-data"
  | "interactive"

function isPerfEnabled(): boolean {
  if (
    typeof performance === "undefined" ||
    typeof performance.mark !== "function"
  ) {
    return false
  }
  try {
    if (
      typeof process !== "undefined" &&
      process.env?.NODE_ENV === "development"
    ) {
      return true
    }
    return (
      typeof localStorage !== "undefined" &&
      localStorage.getItem("xzzdpro:perf") === "1"
    )
  } catch {
    return false
  }
}

export function markPerf(page: string, stage: PerfStage): void {
  if (!isPerfEnabled()) return
  try {
    performance.mark(`xzzdpro:${page}:${stage}`)
  } catch {
    // Ignore mark errors in restricted contexts.
  }
}
