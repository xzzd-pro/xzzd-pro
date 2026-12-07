export const TIMETABLE_CACHE_KEY = "xzzdpro_timetable_cache"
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
    }
  | { status: "login_required" }
  | { status: "error"; message?: string }

interface CachedTimetable {
  studentId: string
  term: string
  savedAt: number
  data: any
}

interface CacheStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<unknown>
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

/**
 * Returns the timetable, preferring a recent cached copy over a request to the academic system.
 *
 * A copy saved for the same student and term within the last 12 hours is
 * returned as is. Otherwise the timetable is fetched; on success it replaces
 * the copy, and on failure the copy (up to 60 days old) is returned marked
 * stale, so an expired academic-system login does not hide the timetable.
 * @param options Student id, current term key, the fetch function, the store, the current time, and `force` to skip the 12-hour reuse.
 * @returns The timetable with its save time, or the fetch failure when no copy is usable.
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
  const cached = readUsable(
    await store.get(TIMETABLE_CACHE_KEY).catch(() => null),
    studentId,
    term,
    now
  )
  if (
    cached &&
    !options.force &&
    now - cached.savedAt < TIMETABLE_REFRESH_AFTER_MS
  ) {
    return { status: "ok", data: cached.data, savedAt: cached.savedAt }
  }

  const fresh = await fetchFresh()
  if (fresh.status === "ok") {
    const entry: CachedTimetable = {
      studentId,
      term,
      savedAt: now,
      data: fresh.data
    }
    await store
      .set(TIMETABLE_CACHE_KEY, entry)
      .catch((error) => console.warn("XZZDPRO: 保存课表缓存失败", error))
    return { status: "ok", data: fresh.data, savedAt: now }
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
