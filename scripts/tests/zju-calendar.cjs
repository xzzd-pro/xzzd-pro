const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const assert = require("node:assert/strict")
const { test } = require("node:test")
const ts = require("typescript")

function loadCalendar() {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../../src/lib/zju-calendar.ts"),
    "utf8"
  )
  const code = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS
    }
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports })
  return exports
}

const cal = loadCalendar()

test("Asia/Shanghai date conversion avoids local-timezone drift across midnight", () => {
  // 2026-12-30T16:30:00Z is 2026-12-31 00:30 in Asia/Shanghai (Student Festival holiday).
  const utcEvening = new Date("2026-12-30T16:30:00Z")
  assert.equal(cal.formatShanghaiDate(utcEvening), "2026-12-31")
  const ctx = cal.getTeachingContext(utcEvening)
  assert.equal(ctx.date, "2026-12-31")
  assert.equal(ctx.dayKind, "holiday")
  assert.equal(ctx.effectiveWeekday, null)
})

test("2025-2026 official calendar boundaries: autumn, winter, spring, summer, exams & vacations", () => {
  // Autumn W1 start & W8 end
  const autumnStart = cal.getTeachingContext("2025-09-15")
  assert.equal(autumnStart.academicYear, "2025-2026")
  assert.equal(autumnStart.longTerm, "秋冬")
  assert.equal(autumnStart.miniTerm, "秋")
  assert.equal(autumnStart.weekOfMiniTerm, 1)
  assert.equal(autumnStart.weekOfLongTerm, 1)
  assert.equal(autumnStart.effectiveWeekday, 1)
  assert.equal(autumnStart.dayKind, "teaching")

  // Autumn exam weekend -> Winter W1 Monday
  assert.equal(cal.getTeachingContext("2025-11-08").dayKind, "exam")
  assert.equal(cal.getTeachingContext("2025-11-09").dayKind, "exam")
  const winterStart = cal.getTeachingContext("2025-11-10")
  assert.equal(winterStart.miniTerm, "冬")
  assert.equal(winterStart.weekOfMiniTerm, 1)
  assert.equal(winterStart.weekOfLongTerm, 9)
  assert.equal(winterStart.dayKind, "teaching")

  // Winter makeup days: 2026-01-05 (makes up 2025-12-31 Wed W8) and 2026-01-06 (makes up 2026-01-01 Thu W8)
  const jan4 = cal.getTeachingContext("2026-01-04")
  assert.equal(jan4.dayKind, "teaching")
  assert.equal(jan4.weekOfMiniTerm, 8)
  assert.equal(jan4.effectiveWeekday, 7)

  const jan5 = cal.getTeachingContext("2026-01-05")
  assert.equal(jan5.dayKind, "makeup")
  assert.equal(jan5.effectiveDate, "2025-12-31")
  assert.equal(jan5.effectiveWeekday, 3)
  assert.equal(jan5.miniTerm, "冬")
  assert.equal(jan5.weekOfMiniTerm, 8)
  assert.equal(jan5.weekOfLongTerm, 16)

  const jan6 = cal.getTeachingContext("2026-01-06")
  assert.equal(jan6.dayKind, "makeup")
  assert.equal(jan6.effectiveDate, "2026-01-01")
  assert.equal(jan6.effectiveWeekday, 4)
  assert.equal(jan6.weekOfMiniTerm, 8)

  assert.equal(cal.getTeachingContext("2026-01-07").dayKind, "exam")
  assert.equal(cal.getTeachingContext("2026-01-16").dayKind, "exam")
  assert.equal(cal.getTeachingContext("2026-01-17").dayKind, "vacation")
  assert.equal(cal.getTeachingContext("2026-03-01").dayKind, "vacation")

  // Spring -> Summer transition: 2026-04-26 exam, 2026-04-27 summer start, 2026-04-28 Tue
  assert.equal(cal.getTeachingContext("2026-04-26").dayKind, "exam")
  const summerStart = cal.getTeachingContext("2026-04-27")
  assert.equal(summerStart.longTerm, "春夏")
  assert.equal(summerStart.miniTerm, "夏")
  assert.equal(summerStart.weekOfMiniTerm, 1)
  assert.equal(summerStart.weekOfLongTerm, 9)
  assert.equal(summerStart.dayKind, "teaching")
  assert.equal(cal.getTeachingContext("2026-04-28").effectiveWeekday, 2)

  // 2026-06-18 is teaching (Summer W8 Thu), 2026-06-19..21 is Dragon Boat holiday, 2026-06-22 makes up 2026-05-04 (Summer W2 Mon, even week!)
  const jun18 = cal.getTeachingContext("2026-06-18")
  assert.equal(jun18.dayKind, "teaching")
  assert.equal(jun18.weekOfMiniTerm, 8)
  assert.equal(cal.getTeachingContext("2026-06-21").dayKind, "holiday")

  const jun22 = cal.getTeachingContext("2026-06-22")
  assert.equal(jun22.dayKind, "makeup")
  assert.equal(jun22.effectiveDate, "2026-05-04")
  assert.equal(jun22.effectiveWeekday, 1)
  assert.equal(jun22.miniTerm, "夏")
  assert.equal(jun22.weekOfMiniTerm, 2)
  assert.equal(jun22.weekOfLongTerm, 10)

  const jun23 = cal.getTeachingContext("2026-06-23")
  assert.equal(jun23.dayKind, "makeup")
  assert.equal(jun23.effectiveDate, "2026-06-19")
  assert.equal(jun23.effectiveWeekday, 5)
  assert.equal(jun23.weekOfMiniTerm, 8)

  assert.equal(cal.getTeachingContext("2026-06-25").dayKind, "exam")
  assert.equal(cal.getTeachingContext("2026-07-05").dayKind, "vacation")
  assert.equal(cal.getTeachingContext("2026-09-13").dayKind, "vacation")
})

test("2026-2027 official calendar boundaries: National Day swaps, Student Festival, summer start", () => {
  const autumnStart = cal.getTeachingContext("2026-09-14")
  assert.equal(autumnStart.academicYear, "2026-2027")
  assert.equal(autumnStart.miniTerm, "秋")
  assert.equal(autumnStart.weekOfMiniTerm, 1)
  assert.equal(autumnStart.dayKind, "teaching")

  // National Day swaps
  const oct17 = cal.getTeachingContext("2026-10-17")
  assert.equal(oct17.dayKind, "makeup")
  assert.equal(oct17.effectiveDate, "2026-10-02")
  assert.equal(oct17.effectiveWeekday, 5)
  assert.equal(oct17.miniTerm, "秋")
  assert.equal(oct17.weekOfMiniTerm, 3)

  // Student Festival holiday & makeup
  const dec30 = cal.getTeachingContext("2026-12-30")
  assert.equal(dec30.dayKind, "teaching")
  assert.equal(dec30.miniTerm, "冬")
  assert.equal(dec30.weekOfMiniTerm, 8)
  assert.equal(dec30.weekOfLongTerm, 16)

  const dec31 = cal.getTeachingContext("2026-12-31")
  assert.equal(dec31.dayKind, "holiday")
  assert.equal(dec31.effectiveDate, null)
  assert.equal(dec31.effectiveWeekday, null)
  assert.match(dec31.notice, /学生节/)

  const jan1 = cal.getTeachingContext("2027-01-01")
  assert.equal(jan1.dayKind, "holiday")

  const jan3 = cal.getTeachingContext("2027-01-03")
  assert.equal(jan3.dayKind, "teaching")
  assert.equal(jan3.weekOfMiniTerm, 8)

  const jan4 = cal.getTeachingContext("2027-01-04")
  assert.equal(jan4.dayKind, "makeup")
  assert.equal(jan4.effectiveDate, "2026-12-31")
  assert.equal(jan4.effectiveWeekday, 4)
  assert.equal(jan4.miniTerm, "冬")
  assert.equal(jan4.weekOfMiniTerm, 8)
  assert.equal(jan4.weekOfLongTerm, 16)

  const jan5 = cal.getTeachingContext("2027-01-05")
  assert.equal(jan5.dayKind, "exam")

  // Spring -> Summer 2027
  assert.equal(cal.getTeachingContext("2027-04-18").dayKind, "exam")
  const summer2027 = cal.getTeachingContext("2027-04-19")
  assert.equal(summer2027.miniTerm, "夏")
  assert.equal(summer2027.longTerm, "春夏")
  assert.equal(summer2027.weekOfMiniTerm, 1)
  assert.equal(summer2027.weekOfLongTerm, 9)
  assert.equal(summer2027.dayKind, "teaching")
  assert.equal(cal.getTeachingContext("2027-04-20").effectiveWeekday, 2)
})

test("future unknown academic year falls back cleanly without strict official claims", () => {
  const future = cal.getTeachingContext("2028-11-15")
  assert.equal(future.academicYear, "2028-2029")
  assert.equal(future.longTerm, "秋冬")
  assert.equal(future.source, "estimated")
  assert.equal(future.dayKind, "unknown")
  assert.equal(future.weekOfMiniTerm, null)
  assert.equal(future.effectiveWeekday, 3)
  assert.match(cal.formatTeachingContextLabel(future), /2028-2029 学年/)
})

test("getActiveLongTermForQuery always returns deterministic academicYear and longTerm", () => {
  assert.deepEqual(
    { ...cal.getActiveLongTermForQuery("2026-12-27") },
    { academicYear: "2026-2027", longTerm: "秋冬" }
  )
  assert.deepEqual(
    { ...cal.getActiveLongTermForQuery("2027-02-10") },
    { academicYear: "2026-2027", longTerm: "春夏" }
  )
  assert.deepEqual(
    { ...cal.getActiveLongTermForQuery("2026-08-20") },
    { academicYear: "2026-2027", longTerm: "秋冬" }
  )
})
