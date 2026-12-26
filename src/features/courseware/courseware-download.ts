import { zipSync, type Zippable } from "fflate"

import { sendToBackground } from "@plasmohq/messaging"

import type { ProcessedCoursewareFile } from "@/types"

export interface CoursewareZipEntry {
  file: ProcessedCoursewareFile
  folder?: string
}

interface DownloadCoursewareZipOptions {
  archiveName: string
  entries: CoursewareZipEntry[]
  onProgress?: (completed: number, total: number) => void
}

export interface CoursewareZipResult {
  downloadedCount: number
  failedFiles: string[]
}

interface FetchFileResponse {
  dataUri?: string
  error?: string
}

const DIRECT_FETCH_TIMEOUT_MS = 60_000
const BACKGROUND_FETCH_TIMEOUT_MS = 65_000

function sanitizePathSegment(value: string): string {
  const sanitized = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^\.+|\.+$/g, "")
    .trim()

  if (!sanitized || sanitized === "." || sanitized === "..") {
    return "未命名"
  }

  return sanitized
}

function ensureZipName(value: string): string {
  const sanitized = sanitizePathSegment(value)
  return sanitized.toLowerCase().endsWith(".zip")
    ? sanitized
    : `${sanitized}.zip`
}

function withDuplicateSuffix(name: string, index: number): string {
  if (index <= 1) return name

  const dotIndex = name.lastIndexOf(".")
  if (dotIndex <= 0) return `${name} (${index})`

  return `${name.slice(0, dotIndex)} (${index})${name.slice(dotIndex)}`
}

function buildZipPath(
  entry: CoursewareZipEntry,
  usedPaths: Map<string, number>
): string {
  const fileName = sanitizePathSegment(entry.file.name)
  const folder = entry.folder ? sanitizePathSegment(entry.folder) : ""
  const basePath = folder ? `${folder}/${fileName}` : fileName
  const duplicateCount = (usedPaths.get(basePath) || 0) + 1

  usedPaths.set(basePath, duplicateCount)

  if (duplicateCount === 1) return basePath

  return folder
    ? `${folder}/${withDuplicateSuffix(fileName, duplicateCount)}`
    : withDuplicateSuffix(fileName, duplicateCount)
}

// Office documents, PDFs, archives and media are already compressed;
// deflating them again costs main-thread time and saves almost nothing.
const STORE_ONLY_EXTENSIONS = new Set([
  "pdf",
  "docx",
  "pptx",
  "xlsx",
  "zip",
  "rar",
  "7z",
  "gz",
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "mp3",
  "mp4",
  "mov",
  "avi",
  "mkv"
])

function compressionLevelFor(path: string): 0 | 6 {
  const ext = path.split(".").pop()?.toLowerCase() || ""
  return STORE_ONLY_EXTENSIONS.has(ext) ? 0 : 6
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")

  link.href = url
  link.download = fileName
  link.style.display = "none"
  document.body.appendChild(link)
  link.click()
  link.remove()

  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs / 1000}s`))
    }, timeoutMs)

    promise.then(
      (value) => {
        globalThis.clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        globalThis.clearTimeout(timer)
        reject(error)
      }
    )
  })
}

async function fetchFileBytesDirect(url: string): Promise<Uint8Array> {
  const controller = new AbortController()
  const timer = globalThis.setTimeout(
    () => controller.abort(),
    DIRECT_FETCH_TIMEOUT_MS
  )

  try {
    // Use same-origin credentials so courses.zju.edu.cn receives cookies on the
    // initial request, while cross-origin CDN redirects drop credentials and match
    // `Access-Control-Allow-Origin: *` without failing CORS.
    const response = await fetch(url, {
      credentials: "same-origin",
      signal: controller.signal
    })

    if (!response.ok) {
      throw new Error(
        `Direct fetch failed: ${response.status} ${response.statusText}`
      )
    }

    return new Uint8Array(await response.arrayBuffer())
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(
        `Direct fetch timed out after ${DIRECT_FETCH_TIMEOUT_MS / 1000}s`
      )
    }
    throw error
  } finally {
    globalThis.clearTimeout(timer)
  }
}

async function fetchFileBytesViaBackground(url: string): Promise<Uint8Array> {
  const response = (await withTimeout(
    sendToBackground({
      name: "fetch-file",
      body: { url }
    } as any),
    BACKGROUND_FETCH_TIMEOUT_MS,
    "Background fetch"
  )) as FetchFileResponse | undefined

  if (!response) {
    throw new Error("No response from background")
  }

  if (response.error) {
    throw new Error(response.error)
  }

  if (!response.dataUri) {
    throw new Error("No data received")
  }

  return new Uint8Array(await (await fetch(response.dataUri)).arrayBuffer())
}

async function fetchFileBytes(url: string): Promise<Uint8Array> {
  try {
    return await fetchFileBytesDirect(url)
  } catch (error) {
    console.warn("XZZDPRO: direct courseware fetch failed, using background", {
      url,
      error: error instanceof Error ? error.message : String(error)
    })
    return await fetchFileBytesViaBackground(url)
  }
}

/**
 * Downloads the downloadable files one by one and saves them as a single zip archive.
 * Individual file failures are skipped so remaining files can still be packaged.
 * @param options Archive name, files to include and a progress callback (completed, total).
 * @returns Counts of downloaded files and names of any files that failed.
 * @throws If none of the files can be downloaded.
 */
export async function downloadCoursewareZip({
  archiveName,
  entries,
  onProgress
}: DownloadCoursewareZipOptions): Promise<CoursewareZipResult> {
  const downloadableEntries = entries.filter((entry) => entry.file.canDownload)
  if (downloadableEntries.length === 0) {
    throw new Error("No downloadable courseware files")
  }

  const zipEntries: Zippable = Object.create(null)
  const usedPaths = new Map<string, number>()
  const failedFiles: string[] = []
  let completed = 0
  let downloadedCount = 0

  for (const entry of downloadableEntries) {
    try {
      const bytes = await fetchFileBytes(entry.file.downloadUrl)
      const zipPath = buildZipPath(entry, usedPaths)
      zipEntries[zipPath] = [bytes, { level: compressionLevelFor(zipPath) }]
      downloadedCount += 1
    } catch (error) {
      failedFiles.push(entry.file.name)
      console.error("XZZDPRO: failed to download courseware file", {
        name: entry.file.name,
        url: entry.file.downloadUrl,
        error: error instanceof Error ? error.message : String(error)
      })
    } finally {
      completed += 1
      onProgress?.(completed, downloadableEntries.length)
    }
  }

  if (downloadedCount === 0) {
    throw new Error("All courseware file downloads failed")
  }

  const zipped = zipSync(zipEntries)
  triggerBlobDownload(
    new Blob([zipped], { type: "application/zip" }),
    ensureZipName(archiveName)
  )

  return { downloadedCount, failedFiles }
}
