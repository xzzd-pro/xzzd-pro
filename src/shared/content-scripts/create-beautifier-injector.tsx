import { useEffect } from "react"

import { useStorage } from "@plasmohq/storage/hook"

import { loadBrandFont } from "@/lib/font-loader"
import { isNativePreviewPage } from "@/lib/native-preview"
import { markPerf } from "@/lib/perf"
import { storage } from "@/lib/storage"
import {
  applyThemeToDocument,
  bootstrapStoredTheme,
  normalizeTheme
} from "@/lib/theme-dom"

import { useBeautifierInitialization } from "./use-beautifier-initialization"

const nativePreview = isNativePreviewPage(window.location.href)
if (nativePreview) {
  document.documentElement.classList.remove("xzzdpro", "dark")
  document.body?.classList.add("xzzdpro-disabled")
}

if (!nativePreview) {
  // If document_start bootstrap already prefetched & applied theme, avoid a duplicate read.
  const bootstrapSnapshot = (globalThis as any).__XZZDPRO_BOOTSTRAP__?.snapshot
  if (!bootstrapSnapshot?.ready) {
    bootstrapStoredTheme(storage)
  }
  void loadBrandFont()
}

type Beautifier = () => void | Promise<void>

interface CreateBeautifierInjectorOptions {
  pageName: string
  beautify: Beautifier
  shouldSkip?: () => boolean
}

const ROOT_CLASS_NAME = "xzzdpro"

function disableBeautification() {
  const rootElement = document.documentElement

  rootElement.classList.remove(ROOT_CLASS_NAME)
  rootElement.classList.remove("dark")
  rootElement.removeAttribute("data-theme")
  rootElement.style.removeProperty("color-scheme")

  document.body?.removeAttribute("data-theme")
  document.body?.classList.add("xzzdpro-disabled")
}

/**
 * Creates the content script component that applies the theme and runs a page beautifier once, unless the user disabled beautification.
 * @param options Page name for logs, the beautifier to run and an optional skip check.
 * @returns The component to export from a content script.
 */
export function createBeautifierInjector({
  pageName,
  beautify,
  shouldSkip
}: CreateBeautifierInjectorOptions) {
  const BeautifierInjector = () => {
    const [theme] = useStorage(
      {
        key: "theme",
        instance: storage
      },
      "light"
    )
    const [beautifyEnabled, , { isLoading }] = useStorage<boolean>(
      {
        key: "beautify-enabled",
        instance: storage
      },
      true
    )
    useBeautifierInitialization({
      pageName,
      beautify,
      shouldSkip,
      enabled: !nativePreview && !isLoading && beautifyEnabled !== false
    })

    useEffect(() => {
      if (nativePreview) {
        disableBeautification()
        return
      }
      if (shouldSkip?.()) return

      if (isLoading) {
        console.log("XZZDPRO: Waiting for storage to load...")
        return
      }

      const rootElement = document.documentElement
      rootElement.classList.add(ROOT_CLASS_NAME)
      applyThemeToDocument(normalizeTheme(theme))

      if (beautifyEnabled === false) {
        console.log("XZZDPRO: beautification is disabled")
        disableBeautification()
        return
      }

      document.body?.classList.remove("xzzdpro-disabled")
      markPerf(pageName, "preferences-ready")
    }, [beautifyEnabled, isLoading, shouldSkip, theme])

    return null
  }

  BeautifierInjector.displayName = "BeautifierInjector"

  return BeautifierInjector
}
