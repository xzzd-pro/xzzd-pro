import type { PlasmoCSConfig } from "plasmo"

import { isNativePreviewPage } from "@/lib/native-preview"
import { markPerf } from "@/lib/perf"
import {
  applyThemeToDocument,
  getFallbackTheme,
  normalizeTheme,
  type XzzdTheme
} from "@/lib/theme-dom"
import type { LayoutState } from "@/types"

export const config: PlasmoCSConfig = {
  matches: ["https://courses.zju.edu.cn/*"],
  run_at: "document_start"
}

export interface BootstrapSnapshot {
  theme: XzzdTheme
  beautifyEnabled: boolean
  pageBackground: { tint?: string; fade?: number } | null
  indexPageLayout: Partial<LayoutState> | null
  sidebarCollapsed: boolean | null
  sidebarWidth: number | null
  ready: boolean
}

export interface BootstrapHandle {
  snapshot: BootstrapSnapshot | null
  promise: Promise<BootstrapSnapshot>
}

declare global {
  // eslint-disable-next-line no-var
  var __XZZDPRO_BOOTSTRAP__: BootstrapHandle | undefined
}

const BOOTSTRAP_KEYS = [
  "theme",
  "beautify-enabled",
  "pageBackground",
  "indexPageLayout",
  "sidebarCollapsed",
  "sidebarWidth"
] as const

// Plasmo's `@plasmohq/storage` serializes values as JSON strings inside chrome.storage.local.
function parseStoredValue<T>(raw: unknown): T | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== "string") return raw as T
  try {
    return JSON.parse(raw) as T
  } catch {
    return raw as unknown as T
  }
}

const TINT_PRESETS: Record<string, { light: string; dark: string }> = {
  mist: { light: "214 32% 94%", dark: "216 24% 9%" },
  mint: { light: "152 22% 93%", dark: "160 16% 8%" },
  apricot: { light: "32 40% 93%", dark: "28 14% 8%" },
  lavender: { light: "256 28% 95%", dark: "256 16% 9%" },
  blossom: { light: "345 36% 95%", dark: "340 12% 9%" }
}

function preApplyBootstrapPreferences(snapshot: BootstrapSnapshot): void {
  const html = document.documentElement
  if (!html) return

  if (!snapshot.beautifyEnabled) {
    html.classList.remove("xzzdpro", "dark")
    html.removeAttribute("data-theme")
    html.style.removeProperty("color-scheme")
    document.body?.classList.add("xzzdpro-disabled")
    return
  }

  html.classList.add("xzzdpro")
  applyThemeToDocument(snapshot.theme)

  const tintId = snapshot.pageBackground?.tint
  const preset = tintId ? TINT_PRESETS[tintId] : undefined
  if (preset && tintId) {
    html.setAttribute("data-page-tint", tintId)
    html.style.setProperty("--page-tint-light", preset.light)
    html.style.setProperty("--page-tint-dark", preset.dark)
  }

  // Pre-inject layout CSS variables so home grid avoids CLS before resize-handlers runs.
  const layout = snapshot.indexPageLayout
  if (layout && typeof layout === "object") {
    if (typeof layout.leftHandleWidth === "number") {
      html.style.setProperty(
        "--xzzd-left-handle-width",
        `${layout.leftHandleWidth}px`
      )
    }
    if (typeof layout.rightHandleWidth === "number") {
      html.style.setProperty(
        "--xzzd-right-handle-width",
        `${layout.rightHandleWidth}px`
      )
    }
    if (typeof layout.welcomeCardHeight === "number") {
      html.style.setProperty(
        "--xzzd-welcome-height",
        `${Math.max(112, layout.welcomeCardHeight)}px`
      )
    }
  }
  if (
    typeof snapshot.sidebarWidth === "number" &&
    Number.isFinite(snapshot.sidebarWidth)
  ) {
    html.style.setProperty("--xzzd-sidebar-width", `${snapshot.sidebarWidth}px`)
  }
}

function runBootstrap(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return
  if (globalThis.__XZZDPRO_BOOTSTRAP__) return

  const href = window.location.href
  const isNative =
    isNativePreviewPage(href) || window.location.hash.startsWith("#/exam")
  if (isNative) {
    document.documentElement?.classList.remove("xzzdpro", "dark")
    document.body?.classList.add("xzzdpro-disabled")
    return
  }

  markPerf("bootstrap", "entry")

  const fallbackTheme = getFallbackTheme()
  // Apply system fallback theme synchronously at document_start to eliminate white flash.
  applyThemeToDocument(fallbackTheme)

  const handle: BootstrapHandle = {
    snapshot: null,
    promise: Promise.resolve({
      theme: fallbackTheme,
      beautifyEnabled: true,
      pageBackground: null,
      indexPageLayout: null,
      sidebarCollapsed: null,
      sidebarWidth: null,
      ready: false
    })
  }

  const storageLocal =
    typeof chrome !== "undefined" ? chrome.storage?.local : undefined
  if (storageLocal && typeof storageLocal.get === "function") {
    handle.promise = new Promise<Record<string, unknown>>((resolve) => {
      try {
        storageLocal.get([...BOOTSTRAP_KEYS], (items) => {
          resolve(items || {})
        })
      } catch {
        resolve({})
      }
    }).then((raw) => {
      const parsedTheme = parseStoredValue<unknown>(raw.theme)
      const parsedEnabled = parseStoredValue<unknown>(raw["beautify-enabled"])
      const parsedBg = parseStoredValue<{ tint?: string; fade?: number }>(
        raw.pageBackground
      )
      const parsedLayout = parseStoredValue<Partial<LayoutState>>(
        raw.indexPageLayout
      )
      const parsedCollapsed = parseStoredValue<boolean>(raw.sidebarCollapsed)
      const parsedWidth = parseStoredValue<number>(raw.sidebarWidth)

      const snapshot: BootstrapSnapshot = {
        theme: normalizeTheme(parsedTheme ?? fallbackTheme),
        beautifyEnabled: parsedEnabled !== false,
        pageBackground:
          parsedBg && typeof parsedBg === "object" ? parsedBg : null,
        indexPageLayout:
          parsedLayout && typeof parsedLayout === "object"
            ? parsedLayout
            : null,
        sidebarCollapsed:
          typeof parsedCollapsed === "boolean" ? parsedCollapsed : null,
        sidebarWidth:
          typeof parsedWidth === "number" && Number.isFinite(parsedWidth)
            ? parsedWidth
            : null,
        ready: true
      }

      handle.snapshot = snapshot
      preApplyBootstrapPreferences(snapshot)
      markPerf("bootstrap", "preferences-ready")
      return snapshot
    })
  }

  globalThis.__XZZDPRO_BOOTSTRAP__ = handle
}

runBootstrap()
