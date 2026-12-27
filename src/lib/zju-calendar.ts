/**
 * Zhejiang University (ZJU) 4-mini-term academic calendar (秋 / 冬 / 春 / 夏).
 *
 * Pure module: no DOM, React, storage, or network dependencies so it can be
 * shared safely between background scripts, content scripts, and Node tests.
 *
 * Official sources:
 * - 2025-2026 H2 notice: https://zdbk.zju.edu.cn/jwglxt/xtgl/xwck_ckLoginNews.html?xwbh=3DC752ACE23BE1DFE0632AB3CA0A6A4A
 * - 2026 H1 notice: https://zdbk.zju.edu.cn/jwglxt/xtgl/xwck_ckLoginNews.html?doType=save&xwbh=4402E817ACAFAFFFE06329B3CA0A748D
 * - 2026-2027 H2 notice: https://zdbk.zju.edu.cn/jwglxt/xtgl/xwck_ckLoginNews.html?xwbh=5ADCDCE300FB9DBBE06329B3CA0A2097
 */

export type LongTerm = "秋冬" | "春夏"
export type MiniTerm = "秋" | "冬" | "春" | "夏"
export type DayKind =
  | "teaching"
  | "makeup"
  | "holiday"
  | "exam"
  | "vacation"
  | "unknown"
export type CalendarSource = "official" | "estimated"

export interface TeachingContext {
  academicYear: string
  longTerm: LongTerm | null
  miniTerm: MiniTerm | null
  weekOfMiniTerm: number | null
  weekOfLongTerm: number | null
  /** Natural calendar date in Asia/Shanghai (YYYY-MM-DD). */
  date: string
  /** Effective teaching date (equals sourceDate on makeup days, null when no regular classes). */
  effectiveDate: string | null
  /** Effective weekday in ZDBK numbering: 1=Monday .. 7=Sunday. */
  effectiveWeekday: number | null
  dayKind: DayKind
  source: CalendarSource
  notice?: string
}

export type DayOverride =
  | {
      kind: "holiday"
      notice: string
    }
  | {
      kind: "makeup"
      /** Original teaching date (YYYY-MM-DD) whose classes are made up on this day. */
      sourceDate: string
      notice: string
    }

export interface MiniTermCalendar {
  name: MiniTerm
  longTerm: LongTerm
  teachingStart: string
  teachingEnd: string
  examStart: string
  examEnd: string
  longWeekOffset: number
}

export interface VacationRange {
  name: string
  start: string
  end: string
  notice: string
}

export interface AcademicCalendar {
  academicYear: string
  rangeStart: string
  rangeEnd: string
  terms: MiniTermCalendar[]
  vacations: VacationRange[]
  overrides: Record<string, DayOverride>
}

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function expandDateRange(
  start: string,
  end: string,
  override: DayOverride
): Record<string, DayOverride> {
  const result: Record<string, DayOverride> = {}
  const startMs = parseDateKeyToUtcMs(start)
  const endMs = parseDateKeyToUtcMs(end)
  for (let ms = startMs; ms <= endMs; ms += DAY_MS) {
    result[formatUtcMsAsDateKey(ms)] = override
  }
  return result
}

function formatUtcMsAsDateKey(utcMs: number): string {
  const d = new Date(utcMs)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, "0")
  const day = String(d.getUTCDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

/**
 * Formats a Date or YYYY-MM-DD string as a YYYY-MM-DD key in Asia/Shanghai (UTC+8).
 * China Standard Time has had a fixed UTC+8 offset with no DST since 1991.
 */
export function formatShanghaiDate(input: Date | string = new Date()): string {
  if (typeof input === "string") {
    const trimmed = input.trim()
    if (DATE_KEY_PATTERN.test(trimmed)) return trimmed
    const parsed = new Date(trimmed)
    if (!Number.isNaN(parsed.getTime())) {
      return formatUtcMsAsDateKey(parsed.getTime() + SHANGHAI_OFFSET_MS)
    }
    throw new RangeError(`Invalid date string: ${input}`)
  }
  return formatUtcMsAsDateKey(input.getTime() + SHANGHAI_OFFSET_MS)
}

export function parseDateKeyToUtcMs(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number)
  return Date.UTC(y, m - 1, d)
}

/** Returns weekday in ZDBK numbering: 1=Monday .. 7=Sunday. */
export function getWeekdayFromDateKey(dateKey: string): number {
  const day = new Date(parseDateKeyToUtcMs(dateKey)).getUTCDay()
  return day === 0 ? 7 : day
}

function diffDays(fromKey: string, toKey: string): number {
  return Math.floor(
    (parseDateKeyToUtcMs(toKey) - parseDateKeyToUtcMs(fromKey)) / DAY_MS
  )
}

function isWithin(dateKey: string, start: string, end: string): boolean {
  return dateKey >= start && dateKey <= end
}

export const OFFICIAL_CALENDARS: Record<string, AcademicCalendar> = {
  "2025-2026": {
    academicYear: "2025-2026",
    rangeStart: "2025-09-15",
    rangeEnd: "2026-09-13",
    terms: [
      {
        name: "秋",
        longTerm: "秋冬",
        teachingStart: "2025-09-15",
        teachingEnd: "2025-11-07",
        examStart: "2025-11-08",
        examEnd: "2025-11-09",
        longWeekOffset: 0
      },
      {
        name: "冬",
        longTerm: "秋冬",
        teachingStart: "2025-11-10",
        teachingEnd: "2026-01-04",
        examStart: "2026-01-07",
        examEnd: "2026-01-16",
        longWeekOffset: 8
      },
      {
        name: "春",
        longTerm: "春夏",
        teachingStart: "2026-03-02",
        teachingEnd: "2026-04-24",
        examStart: "2026-04-25",
        examEnd: "2026-04-26",
        longWeekOffset: 0
      },
      {
        name: "夏",
        longTerm: "春夏",
        teachingStart: "2026-04-27",
        teachingEnd: "2026-06-21",
        examStart: "2026-06-25",
        examEnd: "2026-07-04",
        longWeekOffset: 8
      }
    ],
    vacations: [
      {
        name: "寒假",
        start: "2026-01-17",
        end: "2026-03-01",
        notice: "当前处于寒假，暂无常规教学安排"
      },
      {
        name: "暑假",
        start: "2026-07-05",
        end: "2026-09-13",
        notice: "当前处于暑假，暂无常规教学安排"
      }
    ],
    overrides: {
      "2025-09-28": {
        kind: "makeup",
        sourceDate: "2025-10-07",
        notice: "国庆调休，补上 10 月 7 日（周二）课程"
      },
      ...expandDateRange("2025-10-01", "2025-10-08", {
        kind: "holiday",
        notice: "国庆节 / 中秋节放假，常规本科课程停课"
      }),
      "2025-10-11": {
        kind: "makeup",
        sourceDate: "2025-10-08",
        notice: "国庆调休，补上 10 月 8 日（周三）课程"
      },
      "2025-10-18": {
        kind: "makeup",
        sourceDate: "2025-10-24",
        notice: "校运动会调课，补上 10 月 24 日（周五）课程"
      },
      "2025-10-24": {
        kind: "holiday",
        notice: "校运动会停课"
      },
      "2025-12-31": {
        kind: "holiday",
        notice: "学生节停课"
      },
      "2026-01-01": {
        kind: "holiday",
        notice: "元旦放假，常规本科课程停课"
      },
      "2026-01-05": {
        kind: "makeup",
        sourceDate: "2025-12-31",
        notice: "学生节调休，补上 12 月 31 日（周三）课程"
      },
      "2026-01-06": {
        kind: "makeup",
        sourceDate: "2026-01-01",
        notice: "元旦调休，补上 1 月 1 日（周四）课程"
      },
      ...expandDateRange("2026-04-04", "2026-04-06", {
        kind: "holiday",
        notice: "清明节放假，常规本科课程停课"
      }),
      ...expandDateRange("2026-05-01", "2026-05-05", {
        kind: "holiday",
        notice: "劳动节放假，常规本科课程停课"
      }),
      ...expandDateRange("2026-06-19", "2026-06-21", {
        kind: "holiday",
        notice: "端午节放假，常规本科课程停课"
      }),
      "2026-06-22": {
        kind: "makeup",
        sourceDate: "2026-05-04",
        notice: "劳动节调休，补上 5 月 4 日（周一）课程"
      },
      "2026-06-23": {
        kind: "makeup",
        sourceDate: "2026-06-19",
        notice: "端午节调休，补上 6 月 19 日（周五）课程"
      }
    }
  },
  "2026-2027": {
    academicYear: "2026-2027",
    rangeStart: "2026-09-14",
    rangeEnd: "2027-09-12",
    terms: [
      {
        name: "秋",
        longTerm: "秋冬",
        teachingStart: "2026-09-14",
        teachingEnd: "2026-11-06",
        examStart: "2026-11-07",
        examEnd: "2026-11-08",
        longWeekOffset: 0
      },
      {
        name: "冬",
        longTerm: "秋冬",
        teachingStart: "2026-11-09",
        teachingEnd: "2027-01-03",
        examStart: "2027-01-06",
        examEnd: "2027-01-15",
        longWeekOffset: 8
      },
      {
        name: "春",
        longTerm: "春夏",
        teachingStart: "2027-02-22",
        teachingEnd: "2027-04-16",
        examStart: "2027-04-17",
        examEnd: "2027-04-18",
        longWeekOffset: 0
      },
      {
        name: "夏",
        longTerm: "春夏",
        teachingStart: "2027-04-19",
        teachingEnd: "2027-06-13",
        examStart: "2027-06-15",
        examEnd: "2027-06-26",
        longWeekOffset: 8
      }
    ],
    vacations: [
      {
        name: "寒假",
        start: "2027-01-16",
        end: "2027-02-21",
        notice: "当前处于寒假，暂无常规教学安排"
      },
      {
        name: "暑假",
        start: "2027-06-27",
        end: "2027-09-12",
        notice: "当前处于暑假，暂无常规教学安排"
      }
    ],
    overrides: {
      "2026-09-20": {
        kind: "makeup",
        sourceDate: "2026-10-06",
        notice: "国庆调休，补上 10 月 6 日（周二）课程"
      },
      ...expandDateRange("2026-09-25", "2026-09-27", {
        kind: "holiday",
        notice: "中秋节放假，常规本科课程停课"
      }),
      ...expandDateRange("2026-10-01", "2026-10-07", {
        kind: "holiday",
        notice: "国庆节放假，常规本科课程停课"
      }),
      "2026-10-10": {
        kind: "makeup",
        sourceDate: "2026-10-07",
        notice: "国庆调休，补上 10 月 7 日（周三）课程"
      },
      "2026-10-17": {
        kind: "makeup",
        sourceDate: "2026-10-02",
        notice: "国庆调休，补上 10 月 2 日（周五）课程"
      },
      "2026-12-31": {
        kind: "holiday",
        notice: "学生节停课"
      },
      "2027-01-01": {
        kind: "holiday",
        notice: "元旦放假，常规本科课程停课"
      },
      "2027-01-04": {
        kind: "makeup",
        sourceDate: "2026-12-31",
        notice: "学生节调休，补上 12 月 31 日（周四）课程"
      },
      "2027-04-05": {
        kind: "holiday",
        notice: "清明节放假，常规本科课程停课"
      },
      ...expandDateRange("2027-05-01", "2027-05-02", {
        kind: "holiday",
        notice: "劳动节放假，常规本科课程停课"
      }),
      "2027-06-09": {
        kind: "holiday",
        notice: "端午节放假，常规本科课程停课"
      }
    }
  }
}

function findOfficialCalendar(dateKey: string): AcademicCalendar | null {
  for (const calendar of Object.values(OFFICIAL_CALENDARS)) {
    if (isWithin(dateKey, calendar.rangeStart, calendar.rangeEnd)) {
      return calendar
    }
  }
  return null
}

/**
 * Resolves the raw mini-term & week coordinates of a teaching date without
 * applying holiday/makeup overrides (prevents recursive swap chains).
 */
function resolveRawTermCoordinates(
  calendar: AcademicCalendar,
  dateKey: string
): {
  term: MiniTermCalendar
  weekOfMiniTerm: number
  weekOfLongTerm: number
} | null {
  for (const term of calendar.terms) {
    if (isWithin(dateKey, term.teachingStart, term.teachingEnd)) {
      const weekOfMiniTerm =
        Math.floor(diffDays(term.teachingStart, dateKey) / 7) + 1
      return {
        term,
        weekOfMiniTerm,
        weekOfLongTerm: term.longWeekOffset + weekOfMiniTerm
      }
    }
  }
  return null
}

function estimateAcademicYear(dateKey: string): string {
  const [year, month] = dateKey.split("-").map(Number)
  const startYear = month >= 8 ? year : year - 1
  return `${startYear}-${startYear + 1}`
}

function getEstimatedTeachingContext(dateKey: string): TeachingContext {
  const [, month] = dateKey.split("-").map(Number)
  const academicYear = estimateAcademicYear(dateKey)
  const longTerm: LongTerm = month >= 8 || month === 1 ? "秋冬" : "春夏"
  let miniTerm: MiniTerm | null = null
  if (month === 9 || month === 10) miniTerm = "秋"
  else if (month === 11 || month === 12 || month === 1) miniTerm = "冬"
  else if (month >= 2 && month <= 4) miniTerm = "春"
  else if (month >= 5 && month <= 7) miniTerm = "夏"

  return {
    academicYear,
    longTerm,
    miniTerm,
    weekOfMiniTerm: null,
    weekOfLongTerm: null,
    date: dateKey,
    effectiveDate: dateKey,
    effectiveWeekday: getWeekdayFromDateKey(dateKey),
    dayKind: "unknown",
    source: "estimated",
    notice: "当前学年尚未内置官方校历，已按星期展示课程（教学周仅供参考）"
  }
}

/** Returns the ZJU academic year string (e.g. "2026-2027") for a given date. */
export function getAcademicYear(input: Date | string = new Date()): string {
  const dateKey = formatShanghaiDate(input)
  const official = findOfficialCalendar(dateKey)
  return official ? official.academicYear : estimateAcademicYear(dateKey)
}

/**
 * Computes the complete ZJU teaching context for a date (Asia/Shanghai),
 * separating natural date, effective teaching date (makeup), long term, and mini-term.
 */
export function getTeachingContext(
  input: Date | string = new Date()
): TeachingContext {
  const dateKey = formatShanghaiDate(input)
  const calendar = findOfficialCalendar(dateKey)
  if (!calendar) {
    return getEstimatedTeachingContext(dateKey)
  }

  const override = calendar.overrides[dateKey]
  if (override) {
    if (override.kind === "makeup") {
      const sourceCoords = resolveRawTermCoordinates(
        calendar,
        override.sourceDate
      )
      return {
        academicYear: calendar.academicYear,
        longTerm: sourceCoords?.term.longTerm ?? null,
        miniTerm: sourceCoords?.term.name ?? null,
        weekOfMiniTerm: sourceCoords?.weekOfMiniTerm ?? null,
        weekOfLongTerm: sourceCoords?.weekOfLongTerm ?? null,
        date: dateKey,
        effectiveDate: override.sourceDate,
        effectiveWeekday: getWeekdayFromDateKey(override.sourceDate),
        dayKind: "makeup",
        source: "official",
        notice: override.notice
      }
    }

    const rawCoords = resolveRawTermCoordinates(calendar, dateKey)
    return {
      academicYear: calendar.academicYear,
      longTerm: rawCoords?.term.longTerm ?? null,
      miniTerm: rawCoords?.term.name ?? null,
      weekOfMiniTerm: rawCoords?.weekOfMiniTerm ?? null,
      weekOfLongTerm: rawCoords?.weekOfLongTerm ?? null,
      date: dateKey,
      effectiveDate: null,
      effectiveWeekday: null,
      dayKind: "holiday",
      source: "official",
      notice: override.notice
    }
  }

  const rawCoords = resolveRawTermCoordinates(calendar, dateKey)
  if (rawCoords) {
    return {
      academicYear: calendar.academicYear,
      longTerm: rawCoords.term.longTerm,
      miniTerm: rawCoords.term.name,
      weekOfMiniTerm: rawCoords.weekOfMiniTerm,
      weekOfLongTerm: rawCoords.weekOfLongTerm,
      date: dateKey,
      effectiveDate: dateKey,
      effectiveWeekday: getWeekdayFromDateKey(dateKey),
      dayKind: "teaching",
      source: "official"
    }
  }

  for (const term of calendar.terms) {
    if (isWithin(dateKey, term.examStart, term.examEnd)) {
      return {
        academicYear: calendar.academicYear,
        longTerm: term.longTerm,
        miniTerm: term.name,
        weekOfMiniTerm: null,
        weekOfLongTerm: null,
        date: dateKey,
        effectiveDate: null,
        effectiveWeekday: null,
        dayKind: "exam",
        source: "official",
        notice: `当前处于${term.name}学期考试周，请留意具体考试安排`
      }
    }
    if (dateKey > term.teachingEnd && dateKey < term.examStart) {
      return {
        academicYear: calendar.academicYear,
        longTerm: term.longTerm,
        miniTerm: term.name,
        weekOfMiniTerm: null,
        weekOfLongTerm: null,
        date: dateKey,
        effectiveDate: null,
        effectiveWeekday: null,
        dayKind: "exam",
        source: "official",
        notice: `当前处于${term.name}学期期末复习阶段，暂无常规课程`
      }
    }
  }

  for (const vacation of calendar.vacations) {
    if (isWithin(dateKey, vacation.start, vacation.end)) {
      return {
        academicYear: calendar.academicYear,
        longTerm: null,
        miniTerm: null,
        weekOfMiniTerm: null,
        weekOfLongTerm: null,
        date: dateKey,
        effectiveDate: null,
        effectiveWeekday: null,
        dayKind: "vacation",
        source: "official",
        notice: vacation.notice
      }
    }
  }

  return getEstimatedTeachingContext(dateKey)
}

/**
 * Resolves the academic year + long term ("秋冬" | "春夏") to use when querying
 * ZDBK and keying the long-term timetable cache.
 */
export function getActiveLongTermForQuery(input: Date | string = new Date()): {
  academicYear: string
  longTerm: LongTerm
} {
  const dateKey = formatShanghaiDate(input)
  const ctx = getTeachingContext(dateKey)
  if (ctx.longTerm) {
    return { academicYear: ctx.academicYear, longTerm: ctx.longTerm }
  }
  const [, month] = dateKey.split("-").map(Number)
  if (month === 1) {
    return { academicYear: ctx.academicYear, longTerm: "秋冬" }
  }
  if (month >= 2 && month <= 7) {
    return { academicYear: ctx.academicYear, longTerm: "春夏" }
  }
  const [year] = dateKey.split("-").map(Number)
  return {
    academicYear: `${year}-${year + 1}`,
    longTerm: "秋冬"
  }
}

/** Formats a concise human-readable subtitle for the home page timetable header. */
export function formatTeachingContextLabel(context: TeachingContext): string {
  const parts: string[] = [`${context.academicYear} 学年`]
  if (context.dayKind === "vacation") {
    const [, month] = context.date.split("-").map(Number)
    parts.push(month <= 3 ? "寒假" : "暑假")
    return parts.join(" · ")
  }
  if (context.miniTerm) {
    parts.push(`${context.miniTerm}学期`)
  } else if (context.longTerm) {
    parts.push(`${context.longTerm}学期`)
  }
  if (context.dayKind === "exam") {
    parts.push("考试周")
  } else if (context.weekOfMiniTerm !== null) {
    parts.push(`第 ${context.weekOfMiniTerm} 周`)
  } else if (context.source === "estimated") {
    parts.push("校历推算")
  }
  return parts.join(" · ")
}
