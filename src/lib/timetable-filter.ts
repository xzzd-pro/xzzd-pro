/**
 * Pure ZJU timetable parsing, filtering (mini-term, week ranges, odd/even parity,
 * makeup/holiday/vacation handling), and API course link matching.
 *
 * Zero DOM / chrome / React dependencies so it runs identically in content
 * scripts and Node unit tests.
 */

import type { ApiCourseData } from "@/types"

import type { LongTerm, MiniTerm, TeachingContext } from "./zju-calendar"

export type MatchResult = "match" | "mismatch" | "unknown"
export type WeekParity = "odd" | "even" | "all" | "unknown"
export type WeekBasis = "mini" | "long" | "unknown"

export interface WeekRule {
  ranges: Array<[number, number]>
  parity: WeekParity
  basis: WeekBasis
}

export interface ParsedKcbSegment {
  name: string
  scheduleText: string
  teacher: string
  location: string
}

export interface FilteredTodayCourse {
  parsedName: string
  parsedTeacher: string
  parsedLocation: string
  startPeriod: number
  endPeriod: number
  periodStr: string
  timeRange: string
  link: string
  termLabel?: string
  uncertain?: boolean
}

const PERIOD_TIME_MAP: Record<number, string> = {
  1: "08:00-08:45",
  2: "08:50-09:35",
  3: "10:00-10:45",
  4: "10:50-11:35",
  5: "11:40-12:25",
  6: "13:25-14:05",
  7: "14:10-14:55",
  8: "15:15-15:50",
  9: "16:15-17:00",
  10: "17:05-17:50",
  11: "18:30-19:15",
  12: "19:20-20:05",
  13: "20:10-20:55"
}

const PARITY_CODE_MAP: Record<string, WeekParity> = {
  "0": "odd",
  "1": "even",
  "2": "all"
}

const MINI_TERMS: MiniTerm[] = ["秋", "冬", "春", "夏"]

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const num = Number(code)
      return num > 0 && num <= 0x10ffff ? String.fromCodePoint(num) : ""
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const num = parseInt(hex, 16)
      return num > 0 && num <= 0x10ffff ? String.fromCodePoint(num) : ""
    })
}

/** Pure HTML tag stripper + entity decoder (replaces per-loop DOMParser calls). */
export function stripHtmlTags(raw: unknown): string {
  if (raw == null) return ""
  return decodeHtmlEntities(String(raw).replace(/<[^>]*>/g, " "))
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export function normalizeCourseName(raw: unknown): string {
  return stripHtmlTags(raw)
    .replace(/[\(\[\uFF08\u3010][^\)\]\uFF09\u3011]*[\)\]\uFF09\u3011]/g, "")
    .replace(/[._\-\s]/g, "")
    .toLowerCase()
}

export function normalizeTeacherName(raw: unknown): string {
  return stripHtmlTags(raw)
    .replace(/[\u3001,\uFF0C\/.\s]/g, "")
    .toLowerCase()
}

function looksLikeScheduleLine(text: string): boolean {
  return /(?:第?\d+\s*[-–—~～]\s*\d+\s*周|第\d+(?:[、,，]\d+)*周|单周|双周|\([单双]\)|（[单双]）|\{[^}]*周[^}]*\}|\(\d+(?:[,，-]\d+)*节\)|^(?:秋冬|春夏|秋|冬|春|夏)(?:$|[\s{（(\[第\d]))/.test(
    text
  )
}

/**
 * Splits a ZDBK `kcb` string into one or more course segments.
 * Handles both standard 4-line cells (`name<br>schedule<br>teacher<br>location`)
 * and multi-course cells separated by blank lines (`<br><br>`).
 */
export function parseKcbSegments(kcbStr: unknown): ParsedKcbSegment[] {
  const raw = String(kcbStr ?? "").trim()
  if (!raw) {
    return [{ name: "未知课程", scheduleText: "", teacher: "", location: "" }]
  }

  // Split multi-segment blocks separated by blank lines (<br><br>).
  const blocks = raw
    .split(/(?:<br\s*\/?>\s*){2,}/i)
    .map((block) => block.trim())
    .filter(Boolean)

  const segments: ParsedKcbSegment[] = []
  for (const block of blocks) {
    const parts = block
      .split(/<br\s*\/?>/i)
      .map((part) => stripHtmlTags(part))
      .map((part) => part.replace(/zwf.*$/i, "").trim())
      .filter(Boolean)

    if (parts.length === 0) continue

    const name = parts[0] || "未知课程"
    if (parts.length === 1) {
      segments.push({ name, scheduleText: "", teacher: "", location: "" })
      continue
    }

    if (parts.length === 2) {
      if (looksLikeScheduleLine(parts[1])) {
        segments.push({
          name,
          scheduleText: parts[1],
          teacher: "",
          location: ""
        })
      } else {
        segments.push({
          name,
          scheduleText: "",
          teacher: parts[1],
          location: ""
        })
      }
      continue
    }

    // 3+ parts: detect whether parts[1] is a schedule line (typical ZDBK layout)
    // or teacher (compact layout without schedule line).
    if (looksLikeScheduleLine(parts[1]) || parts.length >= 4) {
      segments.push({
        name,
        scheduleText: parts[1],
        teacher: parts[2] || "",
        location: parts[3] || ""
      })
    } else {
      segments.push({
        name,
        scheduleText: "",
        teacher: parts[1] || "",
        location: parts[2] || ""
      })
    }
  }

  return segments.length > 0
    ? segments
    : [{ name: "未知课程", scheduleText: "", teacher: "", location: "" }]
}

/** Parses explicit Chinese mini-term tokens from a term or schedule string. */
export function parseTermTokens(text: unknown): MiniTerm[] {
  const normalized = stripHtmlTags(text)
  if (!normalized) return []

  const found = new Set<MiniTerm>()
  if (normalized.includes("秋冬")) {
    found.add("秋")
    found.add("冬")
  }
  if (normalized.includes("春夏")) {
    found.add("春")
    found.add("夏")
  }

  // Match standalone or structured mini-term markers (e.g. "2026-2027秋", "冬{第1-8周}", "(春)", "夏学期").
  const remaining = normalized.replace(/秋冬|春夏/g, " ")
  for (const term of MINI_TERMS) {
    const pattern = new RegExp(
      `(?:^|[\\s\\d\\-_/|({（\\[【,])${term}(?:$|学期|[\\s\\d{（(\\[\\]）】),，|第])`
    )
    if (pattern.test(remaining)) {
      found.add(term)
    }
  }

  return MINI_TERMS.filter((t) => found.has(t))
}

function isCombinedTermList(terms: MiniTerm[]): boolean {
  return (
    (terms.includes("秋") && terms.includes("冬")) ||
    (terms.includes("春") && terms.includes("夏"))
  )
}

function getLongTermFromMiniTerms(terms: MiniTerm[]): LongTerm | null {
  const hasAutumnWinter = terms.includes("秋") || terms.includes("冬")
  const hasSpringSummer = terms.includes("春") || terms.includes("夏")
  if (hasAutumnWinter && !hasSpringSummer) return "秋冬"
  if (hasSpringSummer && !hasAutumnWinter) return "春夏"
  return null
}

/**
 * Extracts a course's mini-terms by strict priority:
 * 1. Course-specific ZDBK mini-term field (`xxq`)
 * 2. Course-specific term marker inside `kcb`'s schedule line (not course title!)
 * 3. Uniquely matched XZZD API `semester.name` / `semester.code`
 * 4. Row-level query term fields (`xqmmc`, `xqmc`, `xqm`, `term`, `semester_name`)
 */
export function extractCourseTerms(
  rawCourse: Record<string, any>,
  segment?: ParsedKcbSegment,
  matchedApiCourse?: ApiCourseData | null
): { terms: MiniTerm[]; source: "zdbk_field" | "kcb" | "api" | "none" } {
  const xxqTerms = parseTermTokens(rawCourse?.xxq)
  if (xxqTerms.length > 0) {
    return { terms: xxqTerms, source: "zdbk_field" }
  }

  if (segment?.scheduleText) {
    const parsed = parseTermTokens(segment.scheduleText)
    if (parsed.length > 0) {
      return { terms: parsed, source: "kcb" }
    }
  }

  if (matchedApiCourse?.semester) {
    const apiTerms = parseTermTokens(
      matchedApiCourse.semester.name || matchedApiCourse.semester.code || ""
    )
    if (apiTerms.length > 0) {
      return { terms: apiTerms, source: "api" }
    }
  }

  const fallbackFields = [
    rawCourse?.xqmmc,
    rawCourse?.xqmc,
    rawCourse?.xqm,
    rawCourse?.term,
    rawCourse?.semester_name
  ]
  for (const field of fallbackFields) {
    const parsed = parseTermTokens(field)
    if (parsed.length > 0) {
      return { terms: parsed, source: "zdbk_field" }
    }
  }

  return { terms: [], source: "none" }
}

/** Parses week ranges & parity from ZDBK `zcd` / `kcb` schedule text and `dsz`. */
export function parseWeekRule(
  rawCourse: Record<string, any>,
  segment: ParsedKcbSegment,
  courseTerms: MiniTerm[],
  isMultiSegment = false
): WeekRule {
  const scheduleSources = isMultiSegment
    ? [segment.scheduleText].map((v) => stripHtmlTags(v)).filter(Boolean)
    : [rawCourse?.zcd, segment.scheduleText]
        .map((v) => stripHtmlTags(v))
        .filter(Boolean)
  const combinedSchedule = scheduleSources.join(" ")

  const ranges: Array<[number, number]> = []

  // Match week blocks like "第1-8周", "第1—8周", "第1～8周", "1-4,6-8周", "第1、3、5、7周", "第5周".
  const weekExprMatches = combinedSchedule.matchAll(
    /第?\s*(\d+(?:\s*[-–—~～]\s*\d+)?(?:\s*[,，、]\s*\d+(?:\s*[-–—~～]\s*\d+)?)*)\s*周/g
  )
  for (const match of weekExprMatches) {
    const body = match[1]
    for (const part of body.split(/[,，、]/)) {
      const rangeMatch = part.trim().match(/^(\d+)(?:\s*[-–—~～]\s*(\d+))?$/)
      if (!rangeMatch) continue
      const start = Number(rangeMatch[1])
      const end = rangeMatch[2] ? Number(rangeMatch[2]) : start
      if (start >= 1 && end >= start && end <= 30) {
        ranges.push([start, end])
      }
    }
  }

  // Parity from text
  let textParity: WeekParity | null = null
  const hasOdd = /(?:单周|[(（|]单[)）|]?)/.test(combinedSchedule)
  const hasEven = /(?:双周|[(（|]双[)）|]?)/.test(combinedSchedule)
  if (hasOdd && !hasEven) textParity = "odd"
  else if (hasEven && !hasOdd) textParity = "even"

  // Parity from structured `dsz` field (strictly handle "0" / 0!)
  let dszParity: WeekParity | null = null
  const rawDsz = rawCourse?.dsz
  if (rawDsz !== undefined && rawDsz !== null && String(rawDsz).trim() !== "") {
    const key = String(rawDsz).trim()
    if (key in PARITY_CODE_MAP) {
      dszParity = PARITY_CODE_MAP[key]
    }
  }

  let parity: WeekParity = "all"
  if (
    !isMultiSegment &&
    textParity &&
    dszParity &&
    dszParity !== "all" &&
    textParity !== dszParity
  ) {
    parity = "unknown"
  } else if (textParity) {
    parity = textParity
  } else if (dszParity) {
    parity = dszParity
  }

  // Coordinate basis selection
  const maxWeek = ranges.reduce((max, [, end]) => Math.max(max, end), 0)
  let basis: WeekBasis = "unknown"
  if (maxWeek > 8) {
    basis = "long"
  } else if (courseTerms.length === 1) {
    basis = "mini"
  } else if (isCombinedTermList(courseTerms)) {
    basis = "long"
  }

  return { ranges, parity, basis }
}

export function matchesMiniTerm(
  courseTerms: MiniTerm[],
  activeMiniTerm: MiniTerm | null
): MatchResult {
  if (!activeMiniTerm || courseTerms.length === 0) return "unknown"
  return courseTerms.includes(activeMiniTerm) ? "match" : "mismatch"
}

function weekMatchesRangesAndParity(
  week: number,
  ranges: Array<[number, number]>,
  parity: WeekParity
): MatchResult {
  if (ranges.length > 0) {
    const inRange = ranges.some(([start, end]) => week >= start && week <= end)
    if (!inRange) return "mismatch"
  }
  if (parity === "odd") return week % 2 === 1 ? "match" : "mismatch"
  if (parity === "even") return week % 2 === 0 ? "match" : "mismatch"
  if (parity === "unknown") return "unknown"
  return "match"
}

export function matchesWeekRule(
  rule: WeekRule,
  context: TeachingContext
): MatchResult {
  const hasRanges = rule.ranges.length > 0
  const hasParity = rule.parity === "odd" || rule.parity === "even"
  if (!hasRanges && !hasParity) return "unknown"

  if (rule.basis === "mini") {
    if (context.weekOfMiniTerm === null) return "unknown"
    return weekMatchesRangesAndParity(
      context.weekOfMiniTerm,
      rule.ranges,
      rule.parity
    )
  }

  if (rule.basis === "long") {
    if (context.weekOfLongTerm === null) return "unknown"
    return weekMatchesRangesAndParity(
      context.weekOfLongTerm,
      rule.ranges,
      rule.parity
    )
  }

  // Unknown basis: conservative — only mismatch if NEITHER mini nor long week matches.
  const candidates = [context.weekOfMiniTerm, context.weekOfLongTerm].filter(
    (w): w is number => w !== null
  )
  if (candidates.length === 0) return "unknown"

  let sawMatch = false
  let sawUnknown = false
  for (const week of candidates) {
    const res = weekMatchesRangesAndParity(week, rule.ranges, rule.parity)
    if (res === "match") sawMatch = true
    else if (res === "unknown") sawUnknown = true
  }
  if (sawMatch) return "match"
  if (sawUnknown) return "unknown"
  return "mismatch"
}

interface IndexedApiCourse {
  course: ApiCourseData
  normalizedNames: string[]
  normalizedTeachers: string[]
  semesterText: string
  semesterTerms: MiniTerm[]
}

interface ApiCourseIndex {
  idSet: Set<number>
  byId: Map<number, ApiCourseData>
  byName: Map<string, IndexedApiCourse[]>
}

function buildApiCourseIndex(apiCourses: ApiCourseData[]): ApiCourseIndex {
  const idSet = new Set<number>()
  const byId = new Map<number, ApiCourseData>()
  const byName = new Map<string, IndexedApiCourse[]>()

  for (const course of apiCourses) {
    if (typeof course.id === "number" && course.id > 0) {
      idSet.add(course.id)
      byId.set(course.id, course)
    }
    const normalizedNames = Array.from(
      new Set(
        [course.name, course.display_name]
          .map(normalizeCourseName)
          .filter(Boolean)
      )
    )
    const normalizedTeachers = (course.instructors || [])
      .map((instructor) => normalizeTeacherName(instructor.name))
      .filter(Boolean)
    const semesterText = stripHtmlTags(
      course.semester?.name || course.semester?.code || ""
    )
    const entry: IndexedApiCourse = {
      course,
      normalizedNames,
      normalizedTeachers,
      semesterText,
      semesterTerms: parseTermTokens(semesterText)
    }

    for (const name of normalizedNames) {
      const bucket = byName.get(name)
      if (bucket) {
        if (!bucket.includes(entry)) bucket.push(entry)
      } else {
        byName.set(name, [entry])
      }
    }
  }

  return { idSet, byId, byName }
}

function getDirectCourseId(
  course: Record<string, any>,
  idSet: Set<number>
): number | null {
  const idCandidates = [
    course?.course_id,
    course?.courseId,
    course?.kcid,
    course?.kc_id,
    course?.courseid,
    course?.id
  ]
  for (const candidate of idCandidates) {
    const id = Number(candidate)
    if (Number.isInteger(id) && id > 0 && idSet.has(id)) {
      return id
    }
  }
  return null
}

function findMatchingApiCourse(
  rawCourse: Record<string, any>,
  segment: ParsedKcbSegment,
  index: ApiCourseIndex,
  context: TeachingContext
): ApiCourseData | null {
  const zdbkNames = Array.from(
    new Set(
      [
        segment.name,
        rawCourse?.kcmc,
        rawCourse?.course_name,
        rawCourse?.courseName,
        rawCourse?.kchmc
      ]
        .filter((v): v is string => typeof v === "string")
        .map(normalizeCourseName)
        .filter(Boolean)
    )
  )
  if (zdbkNames.length === 0) return null

  const matchedSet = new Set<IndexedApiCourse>()
  for (const name of zdbkNames) {
    const bucket = index.byName.get(name)
    if (bucket) {
      for (const entry of bucket) matchedSet.add(entry)
    }
  }
  let candidates = Array.from(matchedSet)
  if (candidates.length === 0) return null

  // Narrow by teacher
  const normalizedTeacher = normalizeTeacherName(segment.teacher)
  if (normalizedTeacher && candidates.length > 1) {
    const byTeacher = candidates.filter((entry) =>
      entry.normalizedTeachers.some(
        (t) => normalizedTeacher.includes(t) || t.includes(normalizedTeacher)
      )
    )
    if (byTeacher.length > 0) candidates = byTeacher
  }

  // Narrow by academic year
  if (context.academicYear && candidates.length > 1) {
    const byYear = candidates.filter((entry) =>
      entry.semesterText.includes(context.academicYear)
    )
    if (byYear.length > 0) candidates = byYear
  }

  // Narrow by long term (秋冬 / 春夏)
  if (context.longTerm && candidates.length > 1) {
    const byLongTerm = candidates.filter(
      (entry) =>
        getLongTermFromMiniTerms(entry.semesterTerms) === context.longTerm
    )
    if (byLongTerm.length > 0) candidates = byLongTerm
  }

  return candidates.length === 1 ? candidates[0].course : null
}

function generateCourseUrlById(courseId: number): string {
  if (!courseId) return "#"
  return `https://courses.zju.edu.cn/course/${courseId}/content#/`
}

function formatTermLabel(terms: MiniTerm[]): string | undefined {
  if (terms.length === 0) return undefined
  return terms.join("")
}

function formatTimeRange(startPeriod: number, endPeriod: number): string {
  if (PERIOD_TIME_MAP[startPeriod] && PERIOD_TIME_MAP[endPeriod]) {
    const startTime = PERIOD_TIME_MAP[startPeriod].split("-")[0]
    const endTime = PERIOD_TIME_MAP[endPeriod].split("-")[1]
    return `${startTime}-${endTime}`
  }
  return "时间未知"
}

/**
 * Filters a ZDBK `kbList` down to today's classes according to the resolved
 * ZJU TeachingContext, enriches links from `apiCourses`, deduplicates, and
 * merges consecutive periods of the same class.
 */
export function filterTodayCourses(
  kbList: any[],
  context: TeachingContext,
  apiCourses: ApiCourseData[] = []
): FilteredTodayCourse[] {
  if (!Array.isArray(kbList) || kbList.length === 0) return []
  if (
    context.dayKind === "holiday" ||
    context.dayKind === "vacation" ||
    context.dayKind === "exam" ||
    context.effectiveWeekday === null
  ) {
    return []
  }

  const index = buildApiCourseIndex(Array.isArray(apiCourses) ? apiCourses : [])
  const strictCalendarFiltering =
    context.source === "official" &&
    (context.dayKind === "teaching" || context.dayKind === "makeup")

  const rawEntries: Array<{
    parsedName: string
    parsedTeacher: string
    parsedLocation: string
    startPeriod: number
    endPeriod: number
    link: string
    termLabel?: string
    uncertain?: boolean
  }> = []

  for (const course of kbList) {
    if (!course || typeof course !== "object") continue
    if (Number(course.xqj) !== context.effectiveWeekday) continue

    const startPeriod = Number.parseInt(String(course.djj ?? ""), 10)
    const duration = Number.parseInt(String(course.skcd ?? "1"), 10) || 1
    if (!Number.isFinite(startPeriod) || startPeriod <= 0) continue
    const endPeriod = startPeriod + Math.max(1, duration) - 1

    const segments = parseKcbSegments(course.kcb)
    const directCourseId = getDirectCourseId(course, index.idSet)
    const isMultiSegment = segments.length > 1

    for (const segment of segments) {
      const matchedApi = directCourseId
        ? index.byId.get(directCourseId) ?? null
        : findMatchingApiCourse(course, segment, index, context)

      const { terms: courseTerms } = extractCourseTerms(
        course,
        segment,
        matchedApi
      )
      const weekRule = parseWeekRule(
        course,
        segment,
        courseTerms,
        isMultiSegment
      )

      let uncertain = false
      if (strictCalendarFiltering) {
        const termMatch = matchesMiniTerm(courseTerms, context.miniTerm)
        if (termMatch === "mismatch") continue

        const weekMatch = matchesWeekRule(weekRule, context)
        if (weekMatch === "mismatch") continue

        if (termMatch === "unknown" && weekMatch === "unknown") {
          uncertain = true
        }
      }

      const link = directCourseId
        ? generateCourseUrlById(directCourseId)
        : matchedApi?.id
          ? generateCourseUrlById(matchedApi.id)
          : "#"

      rawEntries.push({
        parsedName: segment.name,
        parsedTeacher: segment.teacher,
        parsedLocation: segment.location,
        startPeriod,
        endPeriod,
        link,
        termLabel: formatTermLabel(courseTerms),
        uncertain
      })
    }
  }

  // Sort by startPeriod, then deduplicate identical rows
  rawEntries.sort((a, b) => {
    if (a.startPeriod !== b.startPeriod) return a.startPeriod - b.startPeriod
    if (a.endPeriod !== b.endPeriod) return a.endPeriod - b.endPeriod
    return a.parsedName.localeCompare(b.parsedName)
  })

  const deduped: typeof rawEntries = []
  const seenKeys = new Set<string>()
  for (const entry of rawEntries) {
    const key = `${entry.parsedName}|${entry.parsedLocation}|${entry.startPeriod}|${entry.endPeriod}`
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    deduped.push(entry)
  }

  // Merge consecutive periods of the same course, teacher, and location
  const merged: typeof rawEntries = []
  for (const next of deduped) {
    const prev = merged[merged.length - 1]
    if (
      prev &&
      prev.parsedName === next.parsedName &&
      prev.parsedTeacher === next.parsedTeacher &&
      prev.parsedLocation === next.parsedLocation &&
      prev.endPeriod + 1 === next.startPeriod
    ) {
      prev.endPeriod = next.endPeriod
      if (prev.link === "#" && next.link !== "#") prev.link = next.link
    } else {
      merged.push({ ...next })
    }
  }

  return merged.map((course) => ({
    parsedName: course.parsedName,
    parsedTeacher: course.parsedTeacher,
    parsedLocation: course.parsedLocation,
    startPeriod: course.startPeriod,
    endPeriod: course.endPeriod,
    periodStr:
      course.startPeriod === course.endPeriod
        ? `${course.startPeriod}`
        : `${course.startPeriod}-${course.endPeriod}`,
    timeRange: formatTimeRange(course.startPeriod, course.endPeriod),
    link: course.link,
    termLabel: course.termLabel,
    uncertain: course.uncertain
  }))
}
