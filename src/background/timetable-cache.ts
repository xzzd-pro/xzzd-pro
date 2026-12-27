export const TIMETABLE_CACHE_KEY = "xzzdpro_timetable_cache"
export const TIMETABLE_CACHE_KEY_PREFIX = "xzzdpro_timetable:v2"
/** A cached timetable newer than this is used without asking the academic system. */
export const TIMETABLE_REFRESH_AFTER_MS = 12 * 60 * 60 * 1000
/** A cached timetable older than this is not shown, even when a refresh fails. */
export const TIMETABLE_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000

export type FreshTimetableResult =
  | { status: "ok"; data: any }
  | { status: "login_required" }
  | { status: "error"; message?: string }

export type TimetableResult =
  | {
      status: "ok"
      data: any
      /** When the timetable was fetched from the academic system. */
      savedAt: number
      /** Set when a refresh failed and an older copy is shown instead. */
      stale?: "login_required" | "error"
      /** Set when returning an existing cached copy that is older than the fresh window and should be revalidated in the background. */
      needsRefresh?: boolean
    }
  | { status: "miss" }
  | { status: "login_required" }
  | { status: "error"; message?: string }

export interface CachedTimetable {
  studentId: string
  term: string
  savedAt: number
  data: any
}

export interface CacheStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<unknown>
}

export function getTimetableCacheKey(studentId: string, term: string): string {
  return `${TIMETABLE_CACHE_KEY_PREFIX}:${studentId}:${term}`
}

function readUsable(
  value: unknown,
  studentId: string,
  term: string,
  now: number
): CachedTimetable | null {
  if (!value || typeof value !== "object") return null
  const cached = value as Partial<CachedTimetable>
  if (
    cached.studentId !== studentId ||
    cached.term !== term ||
    typeof cached.savedAt !== "number" ||
    now - cached.savedAt < 0 ||
    now - cached.savedAt >= TIMETABLE_MAX_AGE_MS ||
    !Array.isArray(cached.data?.kbList)
  ) {
    return null
  }
  return cached as CachedTimetable
}

async function loadUsableEntry(
  store: CacheStore,
  studentId: string,
  term: string,
  now: number
): Promise<CachedTimetable | null> {
  const v2Key = getTimetableCacheKey(studentId, term)
  const v2Value = await store.get(v2Key).catch(() => null)
  const usableV2 = readUsable(v2Value, studentId, term, now)
  if (usableV2) return usableV2

  // Fallback to legacy single-key cache for smooth upgrade & backward compatibility.
  const legacyValue = await store.get(TIMETABLE_CACHE_KEY).catch(() => null)
  return readUsable(legacyValue, studentId, term, now)
}

/**
 * Reads an existing cached timetable without issuing any network requests.
 * Returns `{ status: "miss" }` when absent, expired (>= 60 days), or for a different student/term.
 */
export async function readCachedTimetable(options: {
  studentId: string
  term: string
  store: CacheStore
  now?: number
}): Promise<
  | {
      status: "ok"
      data: any
      savedAt: number
      needsRefresh: boolean
    }
  | { status: "miss" }
> {
  const { studentId, term, store } = options
  const now = options.now ?? Date.now()
  const cached = await loadUsableEntry(store, studentId, term, now)
  if (!cached) {
    return { status: "miss" }
  }
  return {
    status: "ok",
    data: cached.data,
    savedAt: cached.savedAt,
    needsRefresh: now - cached.savedAt >= TIMETABLE_REFRESH_AFTER_MS
  }
}

/** Persists a fetched timetable under the scoped (studentId, term) v2 cache key. */
export async function saveCachedTimetable(options: {
  studentId: string
  term: string
  data: any
  store: CacheStore
  now?: number
}): Promise<number> {
  const { studentId, term, data, store } = options
  const savedAt = options.now ?? Date.now()
  const entry: CachedTimetable = {
    studentId,
    term,
    savedAt,
    data
  }
  const v2Key = getTimetableCacheKey(studentId, term)
  await store
    .set(v2Key, entry)
    .catch((error) => console.warn("XZZDPRO: 保存课表缓存失败", error))
  return savedAt
}

/**
 * Returns the timetable, preferring a recent cached copy over a request to the academic system.
 *
 * A copy saved for the same student and term within the last 12 hours is
 * returned as is. Otherwise the timetable is fetched; on success it replaces
 * the copy, and on failure the copy (up to 60 days old) is returned marked
 * stale, so an expired academic-system login does not hide the timetable.
 */
export async function getCachedTimetable(options: {
  studentId: string
  term: string
  fetchFresh: () => Promise<FreshTimetableResult>
  store: CacheStore
  now?: number
  force?: boolean
}): Promise<TimetableResult> {
  const { studentId, term, fetchFresh, store } = options
  const now = options.now ?? Date.now()
  const cached = await loadUsableEntry(store, studentId, term, now)
  if (
    cached &&
    !options.force &&
    now - cached.savedAt < TIMETABLE_REFRESH_AFTER_MS
  ) {
    return { status: "ok", data: cached.data, savedAt: cached.savedAt }
  }

  const fresh = await fetchFresh()
  if (fresh.status === "ok") {
    const savedAt = await saveCachedTimetable({
      studentId,
      term,
      data: fresh.data,
      store,
      now
    })
    return { status: "ok", data: fresh.data, savedAt }
  }
  if (cached) {
    return {
      status: "ok",
      data: cached.data,
      savedAt: cached.savedAt,
      stale: fresh.status
    }
  }
  return fresh
}
