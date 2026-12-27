const fs = require("node:fs"),
  path = require("node:path"),
  vm = require("node:vm")
const assert = require("node:assert/strict"),
  { test } = require("node:test"),
  ts = require("typescript")
function harness(options) {
  const sends = [],
    renders = [],
    intervals = new Set(),
    errors = [],
    stats = [],
    apiRequests = []
  const detail = { textContent: "" }
  const container = {
    isConnected: true,
    innerHTML: "",
    querySelector: () => detail
  }
  const window = new EventTarget()
  const opened = []
  window.open = (url) => (
    opened.push(url),
    {
      closed: false,
      close() {
        this.closed = true
      }
    }
  )
  let bound = false
  const source =
    fs.readFileSync(
      path.resolve(
        __dirname,
        "../../src/features/home/index-page-beautifier.tsx"
      ),
      "utf8"
    ) + "\nexport { loadAndRenderCourses };"
  const exports = {}
  const code = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React
    }
  }).outputText
  const calCode = ts.transpileModule(
    fs.readFileSync(
      path.resolve(__dirname, "../../src/lib/zju-calendar.ts"),
      "utf8"
    ),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS
      }
    }
  ).outputText
  const calExports = {}
  vm.runInNewContext(calCode, { exports: calExports })

  const filterCode = ts.transpileModule(
    fs.readFileSync(
      path.resolve(__dirname, "../../src/lib/timetable-filter.ts"),
      "utf8"
    ),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS
      }
    }
  ).outputText
  const filterExports = {}
  vm.runInNewContext(filterCode, {
    exports: filterExports,
    require: (name) => {
      if (name === "./zju-calendar") return calExports
      return {}
    }
  })

  vm.runInNewContext(code, {
    exports,
    window,
    document: { querySelector: () => container },
    console: {
      log() {},
      warn() {},
      debug() {},
      error: (...args) => errors.push(args)
    },
    setInterval(fn) {
      intervals.add(fn)
      return fn
    },
    clearInterval(fn) {
      intervals.delete(fn)
    },
    require(name) {
      if (name === "react") return { createElement: (_type, props) => props }
      if (name === "react-dom/client")
        return {
          createRoot: () => ({ render: (x) => renders.push(x), unmount() {} })
        }
      if (name === "@plasmohq/messaging")
        return {
          sendToBackground: (message) =>
            new Promise((resolve, reject) =>
              sends.push({ resolve, reject, body: message.body })
            )
        }
      if (name === "@/lib/zju-calendar") return calExports
      if (name === "@/lib/timetable-filter") return filterExports
      if (name === "@/features/home/home-summary")
        return {
          setSummaryStat: (_root, stat, value) => stats.push([stat, value])
        }
      if (name === "@/shared/api/my-courses-api")
        return {
          createMyCoursesPayload: (x) => x,
          fetchMyCoursesResponse: () => {
            if (options?.deferApiCourses) {
              return new Promise((resolve) =>
                apiRequests.push((courses) =>
                  resolve({ ok: true, json: async () => ({ courses }) })
                )
              )
            }
            return Promise.resolve({
              ok: true,
              json: async () => ({ courses: [] })
            })
          }
        }
      if (name === "@/shared/layout/bindings")
        return {
          bindLayoutControl() {
            if (bound) return null
            bound = true
            return { signal: new AbortController().signal, onCleanup() {} }
          }
        }
      return {}
    }
  })
  return {
    load: exports.loadAndRenderCourses,
    sends,
    intervals,
    renders,
    errors,
    detail,
    window,
    stats,
    opened,
    apiRequests
  }
}
const tick = () => new Promise((resolve) => setImmediate(resolve))
test("an expired login waits for the user, then polling is single flight and stops on service errors", async () => {
  const h = harness(),
    first = h.load("123")
  assert.equal(h.load("123"), first)
  assert.equal(h.sends.length, 1)
  h.sends[0].resolve({ status: "login_required" })
  await first
  // No login tab and no polling until the user asks to sign in.
  assert.equal(h.opened.length, 0)
  assert.equal(h.intervals.size, 0)
  h.detail.onclick()
  assert.equal(h.opened.length, 1)
  assert.equal(h.intervals.size, 1)
  const poll = [...h.intervals][0]
  poll()
  poll()
  assert.equal(h.sends.length, 2)
  assert.equal(h.sends[1].body.force, true)
  h.sends[1].resolve({ status: "error", message: "服务不可用" })
  await tick()
  assert.equal(h.intervals.size, 0)
  assert.equal(h.detail.textContent, "服务不可用")
})
test("bfcache suspension ignores the old reply and refreshes once on restore", async () => {
  const h = harness(),
    first = h.load("123")
  h.window.dispatchEvent(new Event("pagehide"))
  h.sends[0].resolve({ status: "login_required" })
  await first
  assert.equal(h.intervals.size, 0)
  const restored = new Event("pageshow")
  restored.persisted = true
  h.window.dispatchEvent(restored)
  await tick()
  assert.equal(h.sends.length, 2)
  h.sends[1].resolve({ status: "ok", data: { kbList: [] } })
  await tick()
  assert.equal(h.renders.at(-1).loading, false)
})
test("message rejection is handled and does not leave an unhandled promise", async () => {
  const h = harness(),
    first = h.load("123")
  h.sends[0].reject(new Error("message channel is closed"))
  await first
  assert.equal(h.errors.length, 0)
  assert.match(h.detail.textContent, /连接已中断/)
  // The summary shows "—" for today's classes rather than a misleading 0.
  assert.deepEqual(h.stats.at(-1), ["courses", null])
})

test("SWR stale cache renders immediately and refreshes silently in background; manual refresh preserves list", async () => {
  const h = harness()
  const loadPromise = h.load("123")
  assert.equal(h.sends.length, 1)
  assert.equal(h.sends[0].body.mode, "cache-only")

  // Stale cache hit triggers immediate render (loading: false, refreshing: true) + background refresh
  h.sends[0].resolve({
    status: "ok",
    data: { kbList: [] },
    savedAt: Date.now() - 24 * 60 * 60 * 1000,
    needsRefresh: true
  })
  await tick()
  assert.equal(h.renders.at(-1).loading, false)
  assert.equal(h.renders.at(-1).refreshing, true)
  assert.equal(h.sends.length, 2)
  assert.equal(h.sends[1].body.mode, "refresh")

  // Background refresh succeeds -> refreshing becomes false
  h.sends[1].resolve({
    status: "ok",
    data: { kbList: [] },
    savedAt: Date.now()
  })
  await loadPromise
  assert.equal(h.renders.at(-1).loading, false)
  assert.equal(h.renders.at(-1).refreshing, false)
  assert.ok(typeof h.renders.at(-1).termLabel === "string")

  // Manual refresh button keeps loading: false (no skeleton flash) and sets refreshing: true
  h.renders.at(-1).onRefresh()
  assert.equal(h.sends.length, 3)
  assert.equal(h.sends[2].body.force, true)
  assert.equal(h.sends[2].body.mode, "refresh")
  assert.equal(h.renders.at(-1).loading, false)
  assert.equal(h.renders.at(-1).refreshing, true)
  h.sends[2].resolve({
    status: "ok",
    data: { kbList: [] },
    savedAt: Date.now()
  })
  await tick()
  assert.equal(h.renders.at(-1).refreshing, false)
})

test("late-arriving my-courses enriches the latest refreshed timetable without reverting to stale cache", async () => {
  const h = harness({ deferApiCourses: true })
  const weekday = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCDay() || 7
  const loadPromise = h.load("123")

  // 1. Stale cache returns old course A
  h.sends[0].resolve({
    status: "ok",
    data: {
      kbList: [
        {
          xqj: String(weekday),
          djj: "1",
          skcd: "2",
          kcb: "旧课A<br>甲<br>A101"
        }
      ]
    },
    savedAt: Date.now() - 24 * 60 * 60 * 1000,
    needsRefresh: true
  })
  await tick()

  // 2. Background refresh finishes BEFORE my-courses and returns new course B
  h.sends[1].resolve({
    status: "ok",
    data: {
      kbList: [
        {
          xqj: String(weekday),
          djj: "1",
          skcd: "2",
          kcb: "新课B<br>乙<br>B202"
        }
      ]
    },
    savedAt: Date.now()
  })
  await loadPromise

  // 3. my-courses finally resolves late -> must keep 新课B (never revert to 旧课A)
  assert.equal(h.apiRequests.length, 1)
  h.apiRequests[0]([
    {
      id: 999,
      name: "新课B",
      display_name: "新课B",
      instructors: [{ id: 1, name: "乙" }],
      semester: { id: 1, name: "2026-2027秋冬" }
    }
  ])
  await tick()
  await tick()

  const latest = h.renders.at(-1)
  // If today is a regular teaching day, 新课B is enriched with link 999; on holiday/exam/vacation both are empty (still never 旧课A).
  assert.ok(!latest.courses.some((c) => c.parsedName === "旧课A"))
  if (latest.courses.length > 0) {
    assert.equal(latest.courses[0].parsedName, "新课B")
    assert.equal(
      latest.courses[0].link,
      "https://courses.zju.edu.cn/course/999/content#/"
    )
  }
})
