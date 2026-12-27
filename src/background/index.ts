import { storage } from "@/lib/storage"

import { handleDevelopmentPort } from "./development-ports"
import { migrateLegacySyncStorage } from "./migrate-storage"

export {}

if (process.env.NODE_ENV === "development") {
  chrome.runtime.onConnect.addListener(handleDevelopmentPort)
}

// Uploads go through the Plasmo message handler in messages/upload-file.ts.

chrome.runtime.onInstalled.addListener(() => {
  void migrateLegacySyncStorage()
  // Clean up legacy avatar once on install/update instead of on every page load.
  storage.remove("userAvatar").catch(() => {})
})
