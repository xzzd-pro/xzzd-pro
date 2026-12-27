/**
 * Cross-page SWR cache backed by in-memory L1 + inflight deduplication +
 * `chrome.storage.local` L2, plus the Learning Activity Type Index.
 *
 * Pure module: no DOM or React dependencies so it can be unit-tested in Node.
 */

export const API_CACHE_PREFIX = "xzzdpro_api_cache:v1:"
export const API_CACHE_INDEX_KEY = "xzzdpro_api_cache:v1:index"
export const ACTIVITY_TYPE_INDEX_KEY = "xzzdpro_activity_type_index:v1"

const MAX_ENTRY_BYTES = 256 * 1024 // 256 KB per entry
const MAX_TOTAL_BYTES = 1536 * 1024 // 1.5 MB total budget
const MAX_ACTIVITY_TYPE_ENTRIES = 1500

export type CachedActivityType = "courseware" | "homework"

export interface StorageAdapter {
  get(keys: string | string[]): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(keys: string | string[]): Promise<void>
}

interface CacheIndexEntry {
  bytes: number
  savedAt: number
  lastAccessed: number
  tags: string[]
}

type CacheIndex = Record<string, CacheIndexEntry>

interface StoredCacheValue<T> {
  data: T
  savedAt: number
  scope: string
  tags: string[]
}

const memoryCache = new Map<string, StoredCacheValue<unknown>>()
const inflightRequests = new Map<string, Promise<unknown>>()

function getDefaultStorage(): StorageAdapter | null {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return null
  const local = chrome.storage.local
  return {
    get: (keys) =>
      new Promise((resolve) => {
        try {
          local.get(keys, (items) =>
            resolve((items as Record<string, unknown>) || {})
          )
        } catch {
          resolve({})
        }
      }),
    set: (items) =>
      new Promise((resolve) => {
        try {
          local.set(items, () => resolve())
        } catch {
          resolve()
        }
      }),
    remove: (keys) =>
      new Promise((resolve) => {
        try {
          local.remove(keys, () => resolve())
        } catch {
          resolve()
        }
      })
  }
}

function makeScopedKey(scope: string, key: string): string {
  return `${API_CACHE_PREFIX}${scope}:${key}`
}

function estimateJsonBytes(value: unknown): number {
  try {
    return JSON.stringify(value).length
  } catch {
    return Infinity
  }
}

async function readIndex(adapter: StorageAdapter): Promise<CacheIndex> {
  const res = await adapter.get(API_CACHE_INDEX_KEY)
  const raw = res[API_CACHE_INDEX_KEY]
  return raw && typeof raw === "object" ? { ...(raw as CacheIndex) } : {}
}

/**
 * Fetches a resource with L1 memory + inflight deduplication + L2 `chrome.storage.local` SWR.
 *
 * Account scoping: pass a verified `scope` (e.g. `"public"` for course metadata or
 * `user:<id>` for private user data). If `scope` is empty, L2 persistence is skipped
 * to prevent cross-account leakage.
 */
export async function fetchWithSWR<T>(options: {
  scope: string
  key: string
  freshMs: number
  maxAgeMs: number
  tags?: string[]
  fetcher: () => Promise<T | null>
  onRevalidate?: (freshData: T) => void
  storage?: StorageAdapter | null
  now?: number
}): Promise<T | null> {
  const {
    scope,
    key,
    freshMs,
    maxAgeMs,
    tags = [],
    fetcher,
    onRevalidate
  } = options
  const now = options.now ?? Date.now()
  const storageAdapter =
    options.storage !== undefined ? options.storage : getDefaultStorage()

  if (!scope) {
    return fetcher()
  }

  const fullKey = makeScopedKey(scope, key)

  // 1. Check L1 memory cache
  let cached = memoryCache.get(fullKey) as StoredCacheValue<T> | undefined
  if (cached && cached.scope !== scope) {
    cached = undefined
  }

  // 2. Check L2 chrome.storage.local
  if (!cached && storageAdapter) {
    const raw = (await storageAdapter.get(fullKey))[fullKey] as
      | Partial<StoredCacheValue<T>>
      | undefined
    if (
      raw &&
      typeof raw === "object" &&
      raw.scope === scope &&
      typeof raw.savedAt === "number" &&
      now - raw.savedAt >= 0 &&
      now - raw.savedAt < maxAgeMs &&
      raw.data !== undefined
    ) {
      cached = {
        data: raw.data as T,
        savedAt: raw.savedAt,
        scope: raw.scope,
        tags: Array.isArray(raw.tags) ? raw.tags : []
      }
      memoryCache.set(fullKey, cached)
    }
  }

  const persist = async (data: T): Promise<void> => {
    const entry: StoredCacheValue<T> = {
      data,
      savedAt: options.now ?? Date.now(),
      scope,
      tags
    }
    memoryCache.set(fullKey, entry)

    if (!storageAdapter) return
    const bytes = estimateJsonBytes(entry)
    if (!Number.isFinite(bytes) || bytes > MAX_ENTRY_BYTES) return

    const index = await readIndex(storageAdapter)
    index[fullKey] = {
      bytes,
      savedAt: entry.savedAt,
      lastAccessed: entry.savedAt,
      tags
    }

    // Enforce total budget via LRU eviction
    let totalBytes = Object.values(index).reduce(
      (sum, item) => sum + (item.bytes || 0),
      0
    )
    const keysToEvict: string[] = []
    if (totalBytes > MAX_TOTAL_BYTES) {
      const sorted = Object.entries(index)
        .filter(([k]) => k !== fullKey)
        .sort((a, b) => (a[1].lastAccessed || 0) - (b[1].lastAccessed || 0))
      for (const [evictKey, meta] of sorted) {
        if (totalBytes <= MAX_TOTAL_BYTES) break
        delete index[evictKey]
        memoryCache.delete(evictKey)
        keysToEvict.push(evictKey)
        totalBytes -= meta.bytes || 0
      }
    }

    if (keysToEvict.length > 0) {
      await storageAdapter.remove(keysToEvict)
    }
    await storageAdapter.set({
      [fullKey]: entry,
      [API_CACHE_INDEX_KEY]: index
    })
  }

  const runNetwork = (): Promise<T | null> => {
    const existing = inflightRequests.get(fullKey) as
      | Promise<T | null>
      | undefined
    if (existing) return existing

    const task = fetcher()
      .then(async (data) => {
        if (data !== null && data !== undefined) {
          await persist(data)
        }
        return data
      })
      .finally(() => {
        if (inflightRequests.get(fullKey) === task) {
          inflightRequests.delete(fullKey)
        }
      })

    inflightRequests.set(fullKey, task)
    return task
  }

  if (cached) {
    const age = now - cached.savedAt
    if (age < freshMs) {
      return cached.data
    }
    if (age < maxAgeMs) {
      // Stale-while-revalidate: return cached immediately, refresh silently in background.
      void runNetwork().then((freshData) => {
        if (freshData !== null && freshData !== undefined) {
          onRevalidate?.(freshData)
        }
      })
      return cached.data
    }
  }

  return runNetwork()
}

/** Invalidates all cached entries within a scope that carry the given tag (e.g. after homework submit). */
export async function invalidateCacheByTag(
  scope: string,
  tag: string,
  storage?: StorageAdapter | null
): Promise<void> {
  const prefix = `${API_CACHE_PREFIX}${scope}:`
  for (const [key, entry] of memoryCache.entries()) {
    if (key.startsWith(prefix) && entry.tags.includes(tag)) {
      memoryCache.delete(key)
    }
  }

  const adapter = storage !== undefined ? storage : getDefaultStorage()
  if (!adapter) return
  const index = await readIndex(adapter)
  const toRemove: string[] = []
  for (const [key, meta] of Object.entries(index)) {
    if (
      key.startsWith(prefix) &&
      Array.isArray(meta.tags) &&
      meta.tags.includes(tag)
    ) {
      toRemove.push(key)
      delete index[key]
    }
  }
  if (toRemove.length > 0) {
    await adapter.remove(toRemove)
    await adapter.set({ [API_CACHE_INDEX_KEY]: index })
  }
}

/** Clears in-memory cache (useful in unit tests). */
export function clearMemoryApiCache(): void {
  memoryCache.clear()
  inflightRequests.clear()
}

// ---------------------------------------------------------------------------
// Learning Activity Type Index (skips serial getUserId + detectActivityType)
// ---------------------------------------------------------------------------

interface ActivityTypeIndexEntry {
  type: CachedActivityType
  updatedAt: number
}

type ActivityTypeIndex = Record<string, ActivityTypeIndexEntry>

const ACTIVITY_INDEX_TTL_MS = 30 * 24 * 60 * 60 * 1000
const memoryActivityIndex = new Map<string, ActivityTypeIndexEntry>()

const activityKey = (courseId: string, activityId: string | number) =>
  `${courseId}:${activityId}`

export async function getActivityTypeFromIndex(
  courseId: string,
  activityId: string | number,
  storage?: StorageAdapter | null,
  now = Date.now()
): Promise<CachedActivityType | null> {
  if (!courseId || !activityId) return null
  const key = activityKey(courseId, activityId)
  const mem = memoryActivityIndex.get(key)
  if (mem && now - mem.updatedAt < ACTIVITY_INDEX_TTL_MS) {
    return mem.type
  }

  const adapter = storage !== undefined ? storage : getDefaultStorage()
  if (!adapter) return null
  const res = await adapter.get(ACTIVITY_TYPE_INDEX_KEY)
  const raw = res[ACTIVITY_TYPE_INDEX_KEY] as ActivityTypeIndex | undefined
  if (!raw || typeof raw !== "object") return null

  const entry = raw[key]
  if (
    entry &&
    (entry.type === "courseware" || entry.type === "homework") &&
    typeof entry.updatedAt === "number" &&
    now - entry.updatedAt >= 0 &&
    now - entry.updatedAt < ACTIVITY_INDEX_TTL_MS
  ) {
    memoryActivityIndex.set(key, entry)
    return entry.type
  }
  return null
}

export async function recordActivityTypes(
  courseId: string,
  entries: Array<{ activityId: string | number; type: CachedActivityType }>,
  storage?: StorageAdapter | null,
  now = Date.now()
): Promise<void> {
  if (!courseId || entries.length === 0) return

  for (const item of entries) {
    if (!item.activityId) continue
    memoryActivityIndex.set(activityKey(courseId, item.activityId), {
      type: item.type,
      updatedAt: now
    })
  }

  const adapter = storage !== undefined ? storage : getDefaultStorage()
  if (!adapter) return
  const res = await adapter.get(ACTIVITY_TYPE_INDEX_KEY)
  const existing = res[ACTIVITY_TYPE_INDEX_KEY]
  const index: ActivityTypeIndex =
    existing && typeof existing === "object"
      ? { ...(existing as ActivityTypeIndex) }
      : {}

  for (const item of entries) {
    if (!item.activityId) continue
    index[activityKey(courseId, item.activityId)] = {
      type: item.type,
      updatedAt: now
    }
  }

  // Cap total entries to keep index small
  const keys = Object.keys(index)
  if (keys.length > MAX_ACTIVITY_TYPE_ENTRIES) {
    const oldest = keys.sort(
      (a, b) => (index[a].updatedAt || 0) - (index[b].updatedAt || 0)
    )
    const dropCount = keys.length - MAX_ACTIVITY_TYPE_ENTRIES
    for (let i = 0; i < dropCount; i++) {
      delete index[oldest[i]]
    }
  }

  await adapter.set({ [ACTIVITY_TYPE_INDEX_KEY]: index })
}
