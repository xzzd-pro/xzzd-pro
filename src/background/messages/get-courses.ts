import type { PlasmoMessaging } from "@plasmohq/messaging"

import { storage } from "@/lib/storage"
import { getActiveLongTermForQuery, type LongTerm } from "@/lib/zju-calendar"

import { isAllowedMessageSender } from "../sender"
import {
  checkTimetableResponse,
  performBackgroundLogin,
  TimetableRequestError
} from "../timetable-access"
import {
  readCachedTimetable,
  saveCachedTimetable,
  type FreshTimetableResult,
  type TimetableResult
} from "../timetable-cache"

const API_URL = "https://zdbk.zju.edu.cn/jwglxt/kbcx/xskbcx_cxXsKb.html"
const DEFAULT_GNMKDM = "N253508"
const DEFAULT_STUDENT_ID = "" // Removed for privacy
const DEFAULT_SHOW_COUNT = "15"

/**
 * Verified ZDBK long-term query codes.
 * Prefer the real `<option value>` parsed from ZDBK's timetable index HTML;
 * these candidates serve only as fallbacks when HTML parsing fails or retries are needed.
 */
const LONG_TERM_XQM_CANDIDATES: Record<LongTerm, string[]> = {
  秋冬: ["1|秋冬", "3", "1"],
  春夏: ["2|春夏", "12", "2"]
}

type QueryContext = {
  xnm: string
  xqm: string
  xqmmc: string
}

type RequestMode = "auto" | "cache-only" | "refresh"

const YEAR_FIELD_ALIASES = [
  "xnm",
  "xn",
  "xnmc",
  "xnxqmc",
  "academic_year",
  "academicYear",
  "school_year",
  "schoolYear"
]

const TERM_FIELD_ALIASES = [
  "xqm",
  "xq",
  "xqmc",
  "xqmmc",
  "xqmcDisplay",
  "term",
  "semester",
  "semester_name"
]

function toArrayIfPossible(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function getKbListLength(payload: any): number {
  return toArrayIfPossible(payload?.kbList).length
}

function sanitizeStudentId(studentId: string) {
  return String(studentId ?? "").replace(/\D/g, "")
}

function normalizeText(value: unknown): string {
  return String(value ?? "").trim()
}

function normalizeKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_\-\s]/g, "")
}

function getValuesByAliasKeys(
  obj: Record<string, any>,
  aliases: string[]
): string[] {
  const aliasSet = new Set(aliases.map(normalizeKey))
  const result: string[] = []
  Object.keys(obj || {}).forEach((key) => {
    if (!aliasSet.has(normalizeKey(key))) return
    const raw = obj[key]
    if (raw == null) return
    const text = normalizeText(raw)
    if (text) result.push(text)
  })
  return result
}

function getExpectedTermCodes(termName: string): string[] {
  const codeMap: Record<string, string[]> = {
    秋冬: ["1", "3"],
    秋: ["1", "3"],
    冬: ["1", "3"],
    春夏: ["2", "12"],
    春: ["2", "12"],
    夏: ["2", "12"]
  }
  return codeMap[termName] || []
}

function getExpectedTermNames(termName: string): string[] {
  const nameMap: Record<string, string[]> = {
    秋冬: ["秋冬", "秋", "冬"],
    秋: ["秋", "秋冬"],
    冬: ["冬", "秋冬"],
    春夏: ["春夏", "春", "夏"],
    春: ["春", "春夏"],
    夏: ["夏", "春夏"]
  }
  return nameMap[termName] || [termName]
}

function includesAny(source: string, expected: string[]) {
  if (!source) return false
  return expected.some((token) => token && source.includes(token))
}

function termMatches(
  rawTerm: string,
  expectedNames: string[],
  expectedCodes: string[]
) {
  const term = normalizeText(rawTerm)
  if (!term) return true
  if (includesAny(term, expectedNames)) return true
  if (expectedCodes.some((code) => code && term === code)) return true

  const [prefix] = term.split("|")
  if (expectedCodes.some((code) => code && prefix === code)) return true
  return false
}

function yearMatches(
  rawYear: string,
  expectedYear: string,
  expectedStartYear: string
) {
  const year = normalizeText(rawYear)
  if (!year) return true
  return year.includes(expectedYear) || year.includes(expectedStartYear)
}

function collectContextCandidates(target: Record<string, any>) {
  const yearCandidates = [
    ...getValuesByAliasKeys(target, YEAR_FIELD_ALIASES),
    target?.xnm,
    target?.xn,
    target?.xnmc,
    target?.xnxqmc
  ]
    .map(normalizeText)
    .filter(Boolean)

  const termCandidates = [
    ...getValuesByAliasKeys(target, TERM_FIELD_ALIASES),
    target?.xqm,
    target?.xq,
    target?.xqmc,
    target?.xqmmc,
    target?.xqmcDisplay
  ]
    .map(normalizeText)
    .filter(Boolean)

  return { yearCandidates, termCandidates }
}

/**
 * Checks whether the year and term reported by a timetable response match the term that was requested.
 */
function getPayloadContextMatchStatus(payload: any, context: QueryContext) {
  const expectedYear = normalizeText(context.xnm)
  const expectedStartYear = expectedYear.split("-")[0] || expectedYear
  const contextTermText = normalizeText(
    context.xqmmc || context.xqm.split("|")[1] || ""
  )
  const expectedTermNames =
    getExpectedTermNames(contextTermText).filter(Boolean)
  const expectedTermCodes = Array.from(
    new Set(
      [
        ...getExpectedTermCodes(contextTermText),
        ...context.xqm.split("|").map((s) => normalizeText(s))
      ].filter(Boolean)
    )
  )

  const payloadObj = payload && typeof payload === "object" ? payload : {}
  const payloadCandidates = collectContextCandidates(payloadObj)
  const payloadHasMetadata =
    payloadCandidates.yearCandidates.length > 0 ||
    payloadCandidates.termCandidates.length > 0
  const payloadYearOk =
    payloadCandidates.yearCandidates.length === 0
      ? true
      : payloadCandidates.yearCandidates.some((y) =>
          yearMatches(y, expectedYear, expectedStartYear)
        )
  const payloadTermOk =
    payloadCandidates.termCandidates.length === 0
      ? true
      : payloadCandidates.termCandidates.some((t) =>
          termMatches(t, expectedTermNames, expectedTermCodes)
        )

  return {
    payloadObj,
    payloadCandidates,
    payloadHasMetadata,
    payloadYearOk,
    payloadTermOk
  }
}

/**
 * Drops timetable rows that belong to another year or long term, since the
 * academic system sometimes returns stale cross-term data.
 */
function filterKbListByContext(payload: any, context: QueryContext) {
  const kbList = toArrayIfPossible(payload?.kbList)
  if (kbList.length === 0) return payload

  const expectedYear = normalizeText(context.xnm)
  const expectedStartYear = expectedYear.split("-")[0] || expectedYear
  const contextTermText = normalizeText(
    context.xqmmc || context.xqm.split("|")[1] || ""
  )
  const expectedTermNames =
    getExpectedTermNames(contextTermText).filter(Boolean)
  const expectedTermCodes = Array.from(
    new Set(
      [
        ...getExpectedTermCodes(contextTermText),
        ...context.xqm.split("|").map((s) => normalizeText(s))
      ].filter(Boolean)
    )
  )

  const {
    payloadObj,
    payloadCandidates,
    payloadHasMetadata,
    payloadYearOk,
    payloadTermOk
  } = getPayloadContextMatchStatus(payload, context)
  const payloadContextMismatch =
    payloadHasMetadata && (!payloadYearOk || !payloadTermOk)

  if (payloadContextMismatch) {
    console.warn("XZZDPRO: Top-level term metadata mismatched expected context")
    console.warn("XZZDPRO: Expected context:", context)
    console.warn(
      "XZZDPRO: Received top-level year candidates:",
      payloadCandidates.yearCandidates
    )
    console.warn(
      "XZZDPRO: Received top-level term candidates:",
      payloadCandidates.termCandidates
    )
    return {
      ...payloadObj,
      kbList: []
    }
  }

  let metadataHitCount = 0
  const filtered = kbList.filter((course: any) => {
    const courseObj = course && typeof course === "object" ? course : {}
    const { yearCandidates, termCandidates } =
      collectContextCandidates(courseObj)

    if (yearCandidates.length > 0 || termCandidates.length > 0) {
      metadataHitCount += 1
    }

    const yearOk =
      yearCandidates.length === 0
        ? true
        : yearCandidates.some((y) =>
            yearMatches(y, expectedYear, expectedStartYear)
          )

    const termOk =
      termCandidates.length === 0
        ? true
        : termCandidates.some((t) =>
            termMatches(t, expectedTermNames, expectedTermCodes)
          )

    return yearOk && termOk
  })

  if (filtered.length > 0 && metadataHitCount === 0 && !payloadHasMetadata) {
    console.warn(
      "XZZDPRO: Rejecting kbList because term metadata is unverifiable"
    )
    return {
      ...payloadObj,
      kbList: []
    }
  }

  if (filtered.length === 0) {
    if (metadataHitCount === 0) {
      console.warn(
        "XZZDPRO: Term filter found no usable row-level term metadata"
      )
      const firstItem = kbList[0]
      if (firstItem && typeof firstItem === "object") {
        console.warn("XZZDPRO: First kbList item keys:", Object.keys(firstItem))
      }
      if (payloadHasMetadata) {
        console.warn(
          "XZZDPRO: Top-level metadata matched context, allowing raw kbList fallback"
        )
        return payload
      }
      console.warn(
        "XZZDPRO: Rejecting kbList because neither payload nor rows expose term metadata"
      )
      return {
        ...payloadObj,
        kbList: []
      }
    }
    console.warn(
      "XZZDPRO: Term filter removed all entries by strict year/term match"
    )
    return {
      ...payload,
      kbList: []
    }
  }

  if (filtered.length !== kbList.length) {
    console.log(
      `XZZDPRO: Term filter reduced kbList from ${kbList.length} to ${filtered.length}`
    )
  }

  return {
    ...payload,
    kbList: filtered
  }
}

function normalizeXnmVariants(xnm: string): string[] {
  const set = new Set<string>()
  if (xnm) {
    set.add(xnm)
  }

  // Keep full academic year as the primary signal.
  if (/^\d{4}$/.test(xnm)) {
    set.add(`${xnm}-${Number(xnm) + 1}`)
  }

  return Array.from(set)
}

function getXqmVariants(xqm: string, xqmmc: string): QueryContext[] {
  const termText = (xqmmc || xqm.split("|")[1] || "").trim()
  const longTerm: LongTerm | null =
    termText.includes("春") || termText.includes("夏")
      ? "春夏"
      : termText.includes("秋") || termText.includes("冬")
        ? "秋冬"
        : null

  const set = new Set<string>()
  const result: QueryContext[] = []

  const push = (candidateXqm: string, candidateName: string) => {
    const key = `${candidateXqm}|${candidateName}`
    if (!candidateXqm || set.has(key)) return
    set.add(key)
    result.push({
      xnm: "",
      xqm: candidateXqm,
      xqmmc: candidateName || termText
    })
  }

  push(xqm, xqmmc)
  if (longTerm) {
    for (const candidate of LONG_TERM_XQM_CANDIDATES[longTerm]) {
      push(candidate, longTerm)
    }
    push(longTerm, longTerm)
  } else if (termText) {
    push(termText, termText)
  }

  return result
}

/**
 * Resolves the long-term ("秋冬" | "春夏") query context using the ZJU academic calendar.
 * Individual mini-term filtering happens in the home page via `filterTodayCourses`.
 */
function getTermContext(now: Date = new Date()): QueryContext {
  const { academicYear, longTerm } = getActiveLongTermForQuery(now)
  return {
    xnm: academicYear,
    xqm: LONG_TERM_XQM_CANDIDATES[longTerm][0],
    xqmmc: longTerm
  }
}

function getCacheTermKey(now: Date = new Date()): string {
  const { academicYear, longTerm } = getActiveLongTermForQuery(now)
  return `${academicYear}|${longTerm}`
}

function buildForm(studentId: string, context?: QueryContext): URLSearchParams {
  const termContext = getTermContext()
  const xnm = context?.xnm || termContext.xnm
  const xqm = context?.xqm || termContext.xqm
  const xqmmc = context?.xqmmc || termContext.xqmmc
  console.log(`XZZDPRO: Querying for xnm=${xnm}, xqm=${xqm}, xqmmc=${xqmmc}`)

  const form = new URLSearchParams()
  form.set("xnm", xnm)
  form.set("xn", xnm)
  form.set("xqm", xqm)
  form.set("xq", xqm)
  form.set("xqmmc", xqmmc)
  form.set("xxqf", "0")
  form.set("xsfs", "0")
  form.set("kzlx", "ck") // Control Type: Check/View
  form.set("_search", "false")
  form.set("nd", Date.now().toString())
  form.set("queryModel.showCount", DEFAULT_SHOW_COUNT)
  form.set("queryModel.currentPage", "1")
  form.set("queryModel.sortName", "xkkh")
  form.set("queryModel.sortOrder", "asc")
  form.set("time", "0")
  form.set("gnmkdm", DEFAULT_GNMKDM)
  form.set("su", studentId)
  return form
}

function decodeHtmlText(value: string): string {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCharCode(parseInt(code, 16))
    )
}

function stripTags(value: string): string {
  return decodeHtmlText(value.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim()
}

function getAttributeValue(tag: string, attribute: string): string {
  const match = tag.match(
    new RegExp(`\\s${attribute}\\s*=\\s*["']([^"']*)["']`, "i")
  )
  return match ? decodeHtmlText(match[1]).trim() : ""
}

interface SelectOption {
  value: string
  label: string
  selected: boolean
}

function getOptionsFromSelect(html: string, fieldName: string): SelectOption[] {
  const selectRegex = /<select\b[^>]*>[\s\S]*?<\/select>/gi
  let selectMatch: RegExpExecArray | null

  while ((selectMatch = selectRegex.exec(html))) {
    const selectHtml = selectMatch[0]
    const openTag = selectHtml.match(/<select\b[^>]*>/i)?.[0] || ""
    const id = getAttributeValue(openTag, "id")
    const name = getAttributeValue(openTag, "name")
    if (id !== fieldName && name !== fieldName) continue

    const optionMatches = Array.from(
      selectHtml.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)
    )
    return optionMatches.map((option) => ({
      value: getAttributeValue(option[0], "value"),
      label: stripTags(option[2]),
      selected: /\sselected(?:\s|=|>)/i.test(option[1])
    }))
  }

  return []
}

function parseContextFromTimetableIndex(
  html: string,
  preferred?: QueryContext
): QueryContext | null {
  const yearOptions = getOptionsFromSelect(html, "xnm")
  const termOptions = getOptionsFromSelect(html, "xqm")

  const preferredYear = preferred?.xnm || ""
  const preferredStartYear = preferredYear.split("-")[0] || ""
  const yearOption =
    yearOptions.find(
      (o) =>
        preferredYear &&
        (o.value === preferredYear ||
          o.label === preferredYear ||
          (preferredStartYear && o.value === preferredStartYear))
    ) ||
    yearOptions.find((o) => o.selected) ||
    yearOptions[0]

  const preferredTerm = preferred?.xqmmc || ""
  const termOption =
    termOptions.find(
      (o) =>
        preferredTerm &&
        (o.label === preferredTerm ||
          o.value.includes(preferredTerm) ||
          o.label.includes(preferredTerm))
    ) ||
    termOptions.find((o) => o.selected) ||
    termOptions[0]

  const xnm = yearOption?.value || yearOption?.label || ""
  const xqmValue = termOption?.value || ""
  const xqmmc = termOption?.label || xqmValue.split("|")[1] || ""
  const xqm =
    xqmValue.includes("|") || !xqmmc ? xqmValue : `${xqmValue}|${xqmmc}`

  if (!xnm || !xqm) {
    console.warn(
      "XZZDPRO: Could not parse selected term context from timetable page"
    )
    return null
  }

  return { xnm, xqm, xqmmc }
}

async function requestTimetable(form: URLSearchParams, queryUrl: string) {
  const response = await fetch(queryUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest"
    },
    body: form.toString(),
    credentials: "include"
  })
  checkTimetableResponse(response)
  const text = await response.text()
  let data: any
  try {
    data = JSON.parse(text)
  } catch {
    if (/<form[\s\S]*type\s*=\s*["']password["']/i.test(text)) {
      throw new TimetableRequestError("需要登录教务系统", "login_required")
    }
    throw new TimetableRequestError(
      "教务系统返回了非课表数据，请稍后重试。",
      "invalid_response"
    )
  }
  if (!data || !Array.isArray(data.kbList)) {
    throw new TimetableRequestError(
      "教务系统返回的课表格式不正确，请稍后重试。",
      "invalid_response"
    )
  }
  return data
}

async function initTimetablePageContext(
  su: string,
  preferred: QueryContext
): Promise<QueryContext | null> {
  const indexUrl = `https://zdbk.zju.edu.cn/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=${encodeURIComponent(DEFAULT_GNMKDM)}&layout=default&su=${encodeURIComponent(su)}`
  console.log("XZZDPRO: Initializing timetable index context:", indexUrl)
  const indexRes = await fetch(indexUrl, {
    method: "GET",
    credentials: "include"
  })
  console.log(
    "XZZDPRO: Timetable index status:",
    indexRes.status,
    indexRes.statusText
  )
  checkTimetableResponse(indexRes)
  const contentType = indexRes.headers.get("content-type") || ""
  if (!indexRes.ok || !contentType.includes("text/html")) {
    console.warn("XZZDPRO: Skip parsing timetable index context", {
      status: indexRes.status,
      contentType
    })
    return null
  }
  const indexHtml = await indexRes.text()
  const context = parseContextFromTimetableIndex(indexHtml, preferred)
  console.log("XZZDPRO: Timetable index resolved context:", context)
  return context
}

async function applyTermContext(su: string, context: QueryContext) {
  const encodedXqm = encodeURIComponent(context.xqm).replace(/%7C/g, "|")
  const setContextUrl = `https://zdbk.zju.edu.cn/jwglxt/kbcx/xskbcx_cxSfkc.html?xn=${encodeURIComponent(context.xnm)}&xqm=${encodedXqm}&gnmkdm=${encodeURIComponent(DEFAULT_GNMKDM)}&su=${encodeURIComponent(su)}`
  console.log("XZZDPRO: Request set-context URL:", setContextUrl)
  const setContextRes = await fetch(setContextUrl, {
    method: "POST",
    headers: {
      "X-Requested-With": "XMLHttpRequest"
    },
    credentials: "include"
  })
  checkTimetableResponse(setContextRes)
}

// Serialize ZDBK session context switches (`cxSfkc.html`) across distinct requests.
let zdbkSessionLock: Promise<void> = Promise.resolve()

async function withZdbkSessionLock<T>(task: () => Promise<T>): Promise<T> {
  const previous = zdbkSessionLock
  let release!: () => void
  zdbkSessionLock = new Promise<void>((resolve) => {
    release = resolve
  })
  await previous
  try {
    return await task()
  } finally {
    release()
  }
}

/**
 * Fetches the full long-term timetable for the current academic year & long term.
 */
async function fetchTimetable(studentId: string) {
  return withZdbkSessionLock(async () => {
    console.log("XZZDPRO: Starting fetchTimetable...")
    const su = sanitizeStudentId(studentId) || DEFAULT_STUDENT_ID
    const preferredContext = getTermContext()

    // Step 1: Initialize index page context (preferring real `<option value>` matching our target long term).
    const indexContext = await initTimetablePageContext(su, preferredContext)
    const strictContext = indexContext || preferredContext
    console.log("XZZDPRO: Final timetable query context:", strictContext)
    await applyTermContext(su, strictContext)

    // Step 2: Get Data (cxXsKb)
    const queryUrl = `${API_URL}?gnmkdm=${encodeURIComponent(DEFAULT_GNMKDM)}&layout=default&su=${encodeURIComponent(su)}`
    const primaryForm = buildForm(su, strictContext)
    const primaryRawData = await requestTimetable(primaryForm, queryUrl)
    const primaryData = filterKbListByContext(primaryRawData, strictContext)
    let sawContextMismatch =
      getKbListLength(primaryRawData) > 0 && getKbListLength(primaryData) === 0

    // If empty timetable, retry with alternate xnm/xqm long-term formats.
    if (primaryData && getKbListLength(primaryData) === 0) {
      const xnmVariants = normalizeXnmVariants(
        String(primaryData?.xnm || strictContext.xnm)
      )
      const xqmVariants = getXqmVariants(
        String(primaryData?.xqm || strictContext.xqm),
        String(primaryData?.xqmmc || strictContext.xqmmc)
      )
      console.log("XZZDPRO: Retry variants:", { xnmVariants, xqmVariants })

      for (const xnm of xnmVariants) {
        for (const xqmCtx of xqmVariants) {
          const retryCtx: QueryContext = {
            xnm,
            xqm: xqmCtx.xqm,
            xqmmc: xqmCtx.xqmmc
          }
          await applyTermContext(su, retryCtx)
          const retryForm = buildForm(su, retryCtx)
          console.log("XZZDPRO: Retry timetable with context:", retryCtx)
          const retryRawData = await requestTimetable(retryForm, queryUrl)
          const retryData = filterKbListByContext(retryRawData, strictContext)
          if (retryData && getKbListLength(retryData) > 0) {
            return retryData
          }
          if (getKbListLength(retryRawData) > 0) {
            sawContextMismatch = true
          }
        }
      }
    }

    if (sawContextMismatch) {
      throw new TimetableRequestError(
        "教务系统返回的学期与当前学期不匹配，请稍后重试。",
        "invalid_response"
      )
    }

    return primaryData
  })
}

async function getTimetableResponse(
  studentId: string
): Promise<FreshTimetableResult> {
  try {
    return { status: "ok", data: await fetchTimetable(studentId) }
  } catch (error) {
    if (
      error instanceof TimetableRequestError &&
      (error.code === "login_required" ||
        error.status === 901 ||
        error.status === 403)
    ) {
      const login = await performBackgroundLogin()
      if (login === "login_required") return { status: "login_required" }
      if (login === "ok") {
        try {
          return { status: "ok", data: await fetchTimetable(studentId) }
        } catch (retryError) {
          error = retryError
        }
      }
    }
    if (
      error instanceof TimetableRequestError &&
      error.code === "login_required"
    ) {
      return { status: "login_required" }
    }
    return {
      status: "error",
      message:
        error instanceof TimetableRequestError
          ? error.message
          : "无法连接教务系统，请检查网络后重试。"
    }
  }
}

// Coalesce real network refreshes per (studentId, academicYear|longTerm), regardless of `force`.
const pendingRefreshes = new Map<string, Promise<TimetableResult>>()

function refreshTimetableOnce(
  studentId: string,
  termKey: string
): Promise<TimetableResult> {
  const requestKey = `${studentId}|${termKey}`
  const existing = pendingRefreshes.get(requestKey)
  if (existing) return existing

  const task = (async (): Promise<TimetableResult> => {
    const fallbackCached = await readCachedTimetable({
      studentId,
      term: termKey,
      store: storage
    })
    const fresh = await getTimetableResponse(studentId)
    if (fresh.status === "ok") {
      const savedAt = await saveCachedTimetable({
        studentId,
        term: termKey,
        data: fresh.data,
        store: storage
      })
      return { status: "ok", data: fresh.data, savedAt }
    }
    if (fallbackCached.status === "ok") {
      return {
        status: "ok",
        data: fallbackCached.data,
        savedAt: fallbackCached.savedAt,
        stale: fresh.status
      }
    }
    return fresh
  })().finally(() => {
    if (pendingRefreshes.get(requestKey) === task) {
      pendingRefreshes.delete(requestKey)
    }
  })

  pendingRefreshes.set(requestKey, task)
  return task
}

function resolveRequestMode(body: any): RequestMode {
  if (
    body?.mode === "cache-only" ||
    body?.mode === "refresh" ||
    body?.mode === "auto"
  ) {
    return body.mode
  }
  return body?.force === true ? "refresh" : "auto"
}

/**
 * Returns the student's long-term timetable with SWR support.
 * Request body: `{ studentId, force?, mode?: "auto" | "cache-only" | "refresh" }`.
 * - `cache-only`: reads usable cache immediately without waiting for or triggering network fetches.
 * - `auto`: returns fresh cache (<12h) immediately, otherwise coalesces a network refresh.
 * - `refresh` (or `force: true`): skips the fresh window and coalesces a network refresh.
 */
const handler: PlasmoMessaging.MessageHandler = async (req, res) => {
  if (!isAllowedMessageSender(req)) {
    res.send({
      status: "error",
      message: "未授权的请求来源"
    })
    return
  }

  const studentId = sanitizeStudentId(req.body?.studentId)
  const mode = resolveRequestMode(req.body)
  const termKey = getCacheTermKey()

  if (mode === "cache-only") {
    const cached = await readCachedTimetable({
      studentId,
      term: termKey,
      store: storage
    })
    res.send(cached)
    return
  }

  if (mode === "auto") {
    const cached = await readCachedTimetable({
      studentId,
      term: termKey,
      store: storage
    })
    if (cached.status === "ok" && !cached.needsRefresh) {
      res.send({
        status: "ok",
        data: cached.data,
        savedAt: cached.savedAt
      })
      return
    }
  }

  res.send(await refreshTimetableOnce(studentId, termKey))
}

export default handler
