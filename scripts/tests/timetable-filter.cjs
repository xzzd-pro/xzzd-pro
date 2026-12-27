const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const assert = require("node:assert/strict")
const { test } = require("node:test")
const ts = require("typescript")

function compile(relPath) {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../..", relPath),
    "utf8"
  )
  return ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true
    }
  }).outputText
}

function loadModules() {
  const calExports = {}
  vm.runInNewContext(compile("src/lib/zju-calendar.ts"), {
    exports: calExports
  })

  const filterExports = {}
  vm.runInNewContext(compile("src/lib/timetable-filter.ts"), {
    exports: filterExports,
    require: (name) => {
      if (name === "./zju-calendar") return calExports
      throw new Error(`Unexpected require: ${name}`)
    }
  })

  const htmlExports = {}
  vm.runInNewContext(compile("src/lib/html.ts"), {
    exports: htmlExports,
    HTMLAnchorElement: class {},
    HTMLAreaElement: class {},
    require: (name) => {
      if (name === "dompurify") {
        return {
          __esModule: true,
          default: { sanitize: (x) => x, addHook() {} }
        }
      }
      throw new Error(`Unexpected require: ${name}`)
    }
  })

  return { cal: calExports, filter: filterExports, html: htmlExports }
}

const { cal, filter, html } = loadModules()
const clone = (value) => JSON.parse(JSON.stringify(value))

test("distinguishes 秋, 冬, 秋冬 mini-terms and filters accurately in Winter", () => {
  // 2026-11-16 is 2026-2027 冬 W2 (long week 10), Monday (xqj = 1).
  const ctx = cal.getTeachingContext("2026-11-16")
  assert.equal(ctx.miniTerm, "冬")
  assert.equal(ctx.weekOfMiniTerm, 2)
  assert.equal(ctx.weekOfLongTerm, 10)

  const kbList = [
    {
      xqj: "1",
      djj: "1",
      skcd: "2",
      xqm: "1|秋冬",
      kcb: "仅秋课程<br>秋{第1-8周}<br>张老师<br>东1-101"
    },
    {
      xqj: "1",
      djj: "3",
      skcd: "2",
      xqm: "1|秋冬",
      kcb: "仅冬课程<br>冬{第1-8周}<br>李老师<br>东1-102"
    },
    {
      xqj: "1",
      djj: "6",
      skcd: "2",
      xqm: "1|秋冬",
      kcb: "秋冬长学期课<br>秋冬{第1-16周}<br>王老师<br>东1-103"
    }
  ]

  const result = filter.filterTodayCourses(kbList, ctx, [])
  assert.deepEqual(clone(result.map((c) => c.parsedName)), [
    "仅冬课程",
    "秋冬长学期课"
  ])
})

test("handles odd/even parity (including numeric dsz = 0) and week ranges", () => {
  // 2026-11-16: 冬 W2 (even) / long W10 (even), Monday
  const evenCtx = cal.getTeachingContext("2026-11-16")
  // 2026-11-23: 冬 W3 (odd) / long W11 (odd), Monday
  const oddCtx = cal.getTeachingContext("2026-11-23")

  const kbList = [
    {
      xqj: "1",
      djj: "1",
      skcd: "2",
      dsz: 0, // numeric 0 must NOT be treated as falsy!
      kcb: "单周实验<br>冬{第1-8周}<br>赵老师<br>实验楼101"
    },
    {
      xqj: "1",
      djj: "3",
      skcd: "2",
      dsz: "1",
      kcb: "双周研讨<br>冬{第2-8周双周}<br>钱老师<br>西1-202"
    },
    {
      xqj: "1",
      djj: "6",
      skcd: "2",
      dsz: "2",
      kcb: "特定周课程<br>冬{第1、3、5、7周}<br>孙老师<br>西2-303"
    },
    {
      xqj: "1",
      djj: "8",
      skcd: "2",
      kcb: "冲突降级课<br>冬{第1-8周|单周}<br>周老师<br>东2-101",
      dsz: "1" // conflicts with kcb 单周 -> conservative keep!
    }
  ]

  assert.deepEqual(
    clone(
      filter.filterTodayCourses(kbList, evenCtx, []).map((c) => c.parsedName)
    ),
    ["双周研讨", "冲突降级课"]
  )
  assert.deepEqual(
    clone(
      filter.filterTodayCourses(kbList, oddCtx, []).map((c) => c.parsedName)
    ),
    ["单周实验", "特定周课程", "冲突降级课"]
  )
})

test("makeup day inherits original date weekday, mini-term, and parity", () => {
  // 2027-01-04 (Mon) makes up 2026-12-31 (Thu, 冬 W8 even / long W16 even).
  const makeupCtx = cal.getTeachingContext("2027-01-04")
  const kbList = [
    {
      xqj: "1",
      djj: "1",
      skcd: "2",
      kcb: "周一原课程<br>冬{第1-8周}<br>甲<br>A101"
    },
    {
      xqj: "4",
      djj: "1",
      skcd: "2",
      dsz: "0",
      kcb: "周四单周课<br>冬{第1-8周|单周}<br>乙<br>A102"
    },
    {
      xqj: "4",
      djj: "3",
      skcd: "2",
      dsz: "1",
      kcb: "周四双周课<br>冬{第2-8周|双周}<br>丙<br>A103"
    }
  ]

  assert.deepEqual(
    clone(
      filter.filterTodayCourses(kbList, makeupCtx, []).map((c) => c.parsedName)
    ),
    ["周四双周课"]
  )

  // Student Festival holiday itself has no regular classes.
  const holidayCtx = cal.getTeachingContext("2026-12-31")
  assert.deepEqual(clone(filter.filterTodayCourses(kbList, holidayCtx, [])), [])
})

test("course titles containing 春秋 or 仲夏 are never misparsed as mini-terms", () => {
  const winterCtx = cal.getTeachingContext("2026-11-16") // 冬 W2 Mon
  const kbList = [
    {
      xqj: "1",
      djj: "1",
      skcd: "2",
      kcb: "春秋战国史<br>冬{第1-8周}<br>陈老师<br>西1-101"
    },
    {
      xqj: "1",
      djj: "3",
      skcd: "2",
      kcb: "仲夏夜之梦导读<br>李老师<br>西1-102"
    }
  ]
  assert.deepEqual(
    clone(
      filter.filterTodayCourses(kbList, winterCtx, []).map((c) => c.parsedName)
    ),
    ["春秋战国史", "仲夏夜之梦导读"]
  )
})

test("conflict priority between ZDBK fields, kcb, and unique vs ambiguous API courses", () => {
  const autumnCtx = cal.getTeachingContext("2026-09-21") // 秋 W2 Mon

  const apiCourses = [
    {
      id: 101,
      name: "唯一匹配冬课",
      display_name: "唯一匹配冬课",
      instructors: [{ id: 1, name: "张老师" }],
      semester: { id: 1, name: "2026-2027冬" }
    },
    {
      id: 102,
      name: "同名重名课",
      display_name: "同名重名课",
      instructors: [{ id: 2, name: "王老师" }],
      semester: { id: 2, name: "2026-2027冬" }
    },
    {
      id: 103,
      name: "同名重名课",
      display_name: "同名重名课",
      instructors: [{ id: 3, name: "王老师" }],
      semester: { id: 3, name: "2026-2027冬" }
    },
    {
      id: 104,
      name: "正方秋冬优先课",
      display_name: "正方秋冬优先课",
      instructors: [{ id: 4, name: "赵老师" }],
      semester: { id: 4, name: "2026-2027冬" }
    }
  ]

  const kbList = [
    {
      // No xxq/kcb mini-term, only query-level xqm="1|秋冬", uniquely matched API says 冬 -> filtered out in 秋!
      xqj: "1",
      djj: "1",
      skcd: "2",
      xqm: "1|秋冬",
      kcb: "唯一匹配冬课<br>张老师<br>东1-101"
    },
    {
      // Ambiguous API match (2 identical courses) -> do NOT guess, keep!
      xqj: "1",
      djj: "3",
      skcd: "2",
      xqm: "1|秋冬",
      kcb: "同名重名课<br>王老师<br>东1-102"
    },
    {
      // ZDBK kcb explicitly says 秋冬 while API says 冬 -> ZDBK wins, keep and link!
      xqj: "1",
      djj: "6",
      skcd: "2",
      kcb: "正方秋冬优先课<br>秋冬{第1-16周}<br>赵老师<br>东1-103"
    }
  ]

  const result = filter.filterTodayCourses(kbList, autumnCtx, apiCourses)
  assert.deepEqual(clone(result.map((c) => [c.parsedName, c.link])), [
    ["同名重名课", "#"],
    ["正方秋冬优先课", "https://courses.zju.edu.cn/course/104/content#/"]
  ])
})

test("splits multi-segment kcb cells separated by <br><br> and merges consecutive periods", () => {
  const winterCtx = cal.getTeachingContext("2026-11-16") // 冬 W2 Mon
  const kbList = [
    {
      xqj: "1",
      djj: "1",
      skcd: "2",
      kcb: "秋课程A<br>秋{第1-8周}<br>甲<br>东1<br><br>冬课程B<br>冬{第1-8周}<br>乙<br>东2"
    },
    {
      xqj: "1",
      djj: "3",
      skcd: "2",
      kcb: "冬课程B<br>冬{第1-8周}<br>乙<br>东2"
    }
  ]
  const result = filter.filterTodayCourses(kbList, winterCtx, [])
  assert.equal(result.length, 1)
  assert.equal(result[0].parsedName, "冬课程B")
  assert.equal(result[0].periodStr, "1-4")
  assert.equal(result[0].timeRange, "08:00-11:35")
})

test("future estimated calendar does not strictly drop courses by mini-term or week", () => {
  const futureCtx = cal.getTeachingContext("2028-11-13") // Monday, estimated
  const kbList = [
    {
      xqj: "1",
      djj: "1",
      skcd: "2",
      kcb: "未来课程<br>秋{第1-8周|单周}<br>林老师<br>东1-101"
    },
    {
      xqj: "2",
      djj: "1",
      skcd: "2",
      kcb: "周二课程<br>冬{第1-8周}<br>林老师<br>东1-102"
    }
  ]
  assert.deepEqual(
    clone(
      filter.filterTodayCourses(kbList, futureCtx, []).map((c) => c.parsedName)
    ),
    ["未来课程"]
  )
})

test("unified escapeHtml handles null, undefined, 0, quotes and malicious HTML", () => {
  assert.equal(html.escapeHtml(null), "")
  assert.equal(html.escapeHtml(undefined), "")
  assert.equal(html.escapeHtml(0), "0")
  assert.equal(
    html.escapeHtml(`<img src="x" onerror='alert(1)&'>`),
    "&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&amp;&#39;&gt;"
  )
})

test("week parser handles Chinese em-dash/tilde, ignores non-week numbers, and keeps non-adjacent or different-teacher slots separate", () => {
  const winterW1 = cal.getTeachingContext("2026-11-09") // 冬 W1 Mon (long W9)
  const kbList = [
    {
      xqj: "1",
      djj: "1",
      skcd: "2",
      kcb: "中文破折号课<br>冬{第1—8周}<br>张老师<br>东2-102"
    },
    {
      xqj: "1",
      djj: "3",
      skcd: "2",
      kcb: "中文波浪号课<br>冬{第1～8周}<br>李老师<br>东2-102"
    },
    {
      xqj: "1",
      djj: "6",
      skcd: "2",
      // Long weeks 10-12 must NOT match long week 9 (or mini week 1)!
      kcb: "第十到十二周课<br>秋冬{第10-12周}<br>王老师<br>东2-102"
    },
    {
      xqj: "1",
      djj: "7",
      skcd: "2",
      // Non-adjacent slot of same course & room must NOT merge with 1-2!
      kcb: "中文破折号课<br>冬{第1—8周}<br>张老师<br>东2-102"
    },
    {
      xqj: "1",
      djj: "3",
      skcd: "2",
      // Adjacent slot (3-4) with same name & room but DIFFERENT teacher must NOT merge with 1-2!
      kcb: "中文破折号课<br>冬{第1—8周}<br>陈老师<br>东2-102"
    }
  ]

  const result = filter.filterTodayCourses(kbList, winterW1, [])
  assert.deepEqual(
    clone(result.map((c) => [c.parsedName, c.parsedTeacher, c.periodStr])),
    [
      ["中文破折号课", "张老师", "1-2"],
      ["中文波浪号课", "李老师", "3-4"],
      ["中文破折号课", "陈老师", "3-4"],
      ["中文破折号课", "张老师", "7-8"]
    ]
  )
})
