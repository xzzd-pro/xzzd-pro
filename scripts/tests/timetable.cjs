const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const assert = require("node:assert/strict")
const { test } = require("node:test")
const ts = require("typescript")

function load(file, globals = {}, extra = "") {
  const exports = {}
  const source =
    fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8") + extra
  const code = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS
    }
  }).outputText
  vm.runInNewContext(code, {
    exports,
    URL,
    URLSearchParams,
    console,
    ...globals
  })
  return exports
}
function response(status, url, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    json: async () => body
  }
}
const TIMETABLE_URL = "https://zdbk.zju.edu.cn/jwglxt/kbcx/xskbcx_cxXsKb.html"
const SSO_URL = "https://zjuam.zju.edu.cn/cas/login?service=zdbk"
function harness(finalResponse) {
  const calls = [],
    errors = []
  const access = load("src/background/timetable-access.ts", {
    fetch: async (url, options) => {
      calls.push({ url, options })
      if (calls.length === 1)
        return response(200, TIMETABLE_URL, { ssologinurl: SSO_URL })
      return finalResponse
    }
  })
  const cache = load("src/background/timetable-cache.ts")
  const sender = load("src/background/sender.ts")
  const calendar = load("src/lib/zju-calendar.ts")
  const saved = new Map()
  const storage = {
    get: async (key) => saved.get(key),
    set: async (key, value) => void saved.set(key, value)
  }
  const backend = load(
    "src/background/messages/get-courses.ts",
    {
      fetch: async () => finalResponse,
      require: (name) =>
        name === "../timetable-cache"
          ? cache
          : name === "../sender"
            ? sender
            : name === "@/lib/zju-calendar"
              ? calendar
              : name === "@/lib/storage"
                ? { storage }
                : access,
      console: { log() {}, warn() {}, error: (...args) => errors.push(args) }
    },
    "\nexport { requestTimetable, getTimetableResponse, parseContextFromTimetableIndex, getCacheTermKey, withZdbkSessionLock }; export function setFetch(f: any) { fetchTimetable = f; }"
  )
  return { access, backend, cache, calendar, calls, errors, saved }
}

test("901 is a recoverable access failure, without an unsupported VPN diagnosis", async () => {
  const h = harness(response(901, TIMETABLE_URL, ""))
  await assert.rejects(
    h.backend.requestTimetable(new URLSearchParams(), TIMETABLE_URL),
    (error) =>
      error.code === "unavailable" &&
      error.status === 901 &&
      !/VPN/.test(error.message)
  )
  assert.equal(h.errors.length, 0)
})
test("SSO login page and a successful 200 response at ZDBK are distinct states", async () => {
  const login = harness(response(200, SSO_URL, "login"))
  assert.equal(await login.access.performBackgroundLogin(), "login_required")
  const success = harness(
    response(
      200,
      "https://zdbk.zju.edu.cn/jwglxt/xtgl/index_initMenu.html",
      "home"
    )
  )
  assert.equal(await success.access.performBackgroundLogin(), "ok")
  assert.equal(success.calls.length, 2)
  assert.equal(success.calls[1].options.redirect, "follow")
})
test("SSO service error is unavailable, not login required or success", async () => {
  const h = harness(response(503, TIMETABLE_URL, "unavailable"))
  assert.equal(await h.access.performBackgroundLogin(), "unavailable")
})
test("HTML login pages are distinguished from malformed timetable data", async () => {
  const login = harness(
    response(200, TIMETABLE_URL, '<form><input type="password"></form>')
  )
  await assert.rejects(
    login.backend.requestTimetable(new URLSearchParams(), TIMETABLE_URL),
    (e) => e.code === "login_required"
  )
  const bad = harness(
    response(200, TIMETABLE_URL, { message: "gateway error" })
  )
  await assert.rejects(
    bad.backend.requestTimetable(new URLSearchParams(), TIMETABLE_URL),
    (e) => e.code === "invalid_response"
  )
  const empty = harness(response(200, TIMETABLE_URL, { kbList: [] }))
  assert.equal(
    (await empty.backend.requestTimetable(new URLSearchParams(), TIMETABLE_URL))
      .kbList.length,
    0
  )
})
test("network failures never trigger login; access recovery retries only once", async () => {
  const offline = harness(null)
  offline.backend.setFetch(async () => {
    throw new TypeError("offline")
  })
  assert.equal(
    (await offline.backend.getTimetableResponse("123")).status,
    "error"
  )
  assert.equal(offline.calls.length, 0)
  const h = harness(response(200, TIMETABLE_URL, "home"))
  let attempts = 0
  h.backend.setFetch(async () => {
    attempts++
    throw new h.access.TimetableRequestError("901", "unavailable", 901)
  })
  assert.equal((await h.backend.getTimetableResponse("123")).status, "error")
  assert.equal(attempts, 2)
})
test("concurrent requests share one operation; later ones use the cache unless forced", async () => {
  const h = harness(null)
  let resolve,
    attempts = 0
  h.backend.setFetch(() => {
    attempts++
    return new Promise((r) => {
      resolve = r
    })
  })
  const replies = []
  const first = h.backend.default(
    { body: { studentId: "123" } },
    { send: (value) => replies.push(value) }
  )
  const second = h.backend.default(
    { body: { studentId: "123" } },
    { send: (value) => replies.push(value) }
  )
  await new Promise((r) => setImmediate(r))
  assert.equal(attempts, 1)
  resolve({ kbList: [] })
  await Promise.all([first, second])
  assert.equal(replies.length, 2)
  await h.backend.default({ body: { studentId: "123" } }, { send() {} })
  assert.equal(attempts, 1)
  const forced = h.backend.default(
    { body: { studentId: "123", force: true } },
    { send() {} }
  )
  await new Promise((r) => setImmediate(r))
  assert.equal(attempts, 2)
  resolve({ kbList: [] })
  await forced
})
test("development port disconnect consumes lastError and reports unexpected failures", () => {
  let callback,
    reads = 0,
    message =
      "The page keeping the extension port is moved into back/forward cache, so the message channel is closed."
  const errors = []
  const runtime = {
    get lastError() {
      reads++
      return { message }
    }
  }
  const { handleDevelopmentPort } = load(
    "src/background/development-ports.ts",
    {
      chrome: { runtime },
      console: { error: (...args) => errors.push(args) }
    }
  )
  handleDevelopmentPort({
    name: "__plasmo_runtime_script_test",
    onDisconnect: {
      addListener: (fn) => {
        callback = fn
      }
    }
  })
  callback()
  assert.equal(reads, 1)
  assert.equal(errors.length, 0)
  message = "Unexpected failure"
  callback()
  assert.equal(errors.length, 1)
  callback = null
  handleDevelopmentPort({
    name: "business",
    onDisconnect: {
      addListener: (fn) => {
        callback = fn
      }
    }
  })
  assert.equal(callback, null)
})

function cacheHarness(stored) {
  const cache = load("src/background/timetable-cache.ts")
  const store = {
    value: stored,
    async get() {
      return this.value
    },
    async set(_key, value) {
      this.value = value
    }
  }
  return { cache, store }
}
const HOUR = 60 * 60 * 1000
const timetable = (name) => ({ kbList: [{ kcb: name }] })

test("a recent cached timetable is reused without asking the academic system", async () => {
  const { cache, store } = cacheHarness({
    studentId: "s1",
    term: "2026-2027|2|冬",
    savedAt: 0,
    data: timetable("old")
  })
  let fetches = 0
  const result = await cache.getCachedTimetable({
    studentId: "s1",
    term: "2026-2027|2|冬",
    store,
    now: 11 * HOUR,
    fetchFresh: async () => {
      fetches++
      return { status: "ok", data: timetable("new") }
    }
  })
  assert.equal(fetches, 0)
  assert.equal(result.data.kbList[0].kcb, "old")
  assert.equal(result.stale, undefined)
})

test("an old cached timetable is refreshed, and replaced on success", async () => {
  const { cache, store } = cacheHarness({
    studentId: "s1",
    term: "t",
    savedAt: 0,
    data: timetable("old")
  })
  const result = await cache.getCachedTimetable({
    studentId: "s1",
    term: "t",
    store,
    now: 13 * HOUR,
    fetchFresh: async () => ({ status: "ok", data: timetable("new") })
  })
  assert.equal(result.data.kbList[0].kcb, "new")
  assert.equal(result.savedAt, 13 * HOUR)
  assert.equal(store.value.data.kbList[0].kcb, "new")
})

test("an expired academic-system login shows the cached timetable marked stale", async () => {
  for (const status of ["login_required", "error"]) {
    const { cache, store } = cacheHarness({
      studentId: "s1",
      term: "t",
      savedAt: 0,
      data: timetable("old")
    })
    const result = await cache.getCachedTimetable({
      studentId: "s1",
      term: "t",
      store,
      now: 5 * 24 * HOUR,
      fetchFresh: async () => ({ status })
    })
    assert.equal(result.status, "ok")
    assert.equal(result.stale, status)
    assert.equal(result.savedAt, 0)
  }
})

test("force refreshes a recent copy; other students, terms and old copies are ignored", async () => {
  const entry = {
    studentId: "s1",
    term: "t",
    savedAt: 0,
    data: timetable("old")
  }
  for (const [options, now] of [
    [{ studentId: "s1", term: "t", force: true }, HOUR],
    [{ studentId: "s2", term: "t" }, HOUR],
    [{ studentId: "s1", term: "next" }, HOUR],
    [{ studentId: "s1", term: "t" }, 61 * 24 * HOUR]
  ]) {
    const { cache, store } = cacheHarness({ ...entry })
    let fetches = 0
    const result = await cache.getCachedTimetable({
      ...options,
      store,
      now,
      fetchFresh: async () => {
        fetches++
        return { status: "login_required" }
      }
    })
    assert.equal(fetches, 1)
    assert.equal(
      result.status,
      options.force ? "ok" : "login_required",
      JSON.stringify(options)
    )
  }
})

test("SWR cache-only mode returns miss, fresh, or needsRefresh without network; auto + force coalesce into one refresh", async () => {
  const h = harness(null)
  let resolveFetch
  let attempts = 0
  h.backend.setFetch(() => {
    attempts++
    return new Promise((r) => {
      resolveFetch = r
    })
  })

  // 1. Cold start cache-only -> miss, zero network calls
  let reply
  await h.backend.default(
    { body: { studentId: "123", mode: "cache-only" } },
    { send: (v) => (reply = v) }
  )
  assert.deepEqual({ ...reply }, { status: "miss" })
  assert.equal(attempts, 0)

  // 2. Concurrent auto + force refresh share a single in-flight fetch!
  const replies = []
  const autoReq = h.backend.default(
    { body: { studentId: "123", mode: "auto" } },
    { send: (v) => replies.push(v) }
  )
  const forceReq = h.backend.default(
    { body: { studentId: "123", force: true, mode: "refresh" } },
    { send: (v) => replies.push(v) }
  )
  await new Promise((r) => setImmediate(r))
  assert.equal(attempts, 1)
  resolveFetch({ kbList: [{ kcb: "高等数学" }] })
  await Promise.all([autoReq, forceReq])
  assert.equal(replies.length, 2)
  assert.equal(replies[0].status, "ok")
  assert.equal(replies[1].status, "ok")

  // 3. Subsequent cache-only hits fresh copy (needsRefresh: false)
  await h.backend.default(
    { body: { studentId: "123", mode: "cache-only" } },
    { send: (v) => (reply = v) }
  )
  assert.equal(reply.status, "ok")
  assert.equal(reply.needsRefresh, false)
  assert.equal(reply.data.kbList[0].kcb, "高等数学")

  // 4. Stale copy (>12h) returns needsRefresh: true via cache-only
  const termKey = h.backend.getCacheTermKey()
  const v2Key = h.cache.getTimetableCacheKey("123", termKey)
  const stored = h.saved.get(v2Key)
  h.saved.set(v2Key, { ...stored, savedAt: Date.now() - 24 * HOUR })
  await h.backend.default(
    { body: { studentId: "123", mode: "cache-only" } },
    { send: (v) => (reply = v) }
  )
  assert.equal(reply.status, "ok")
  assert.equal(reply.needsRefresh, true)
  assert.equal(attempts, 1)

  // 5. Another student's cache is isolated under v2 keys
  await h.backend.default(
    { body: { studentId: "456", mode: "cache-only" } },
    { send: (v) => (reply = v) }
  )
  assert.deepEqual({ ...reply }, { status: "miss" })
})

test("parseContextFromTimetableIndex prefers matching long-term option over unrelated default", () => {
  const h = harness(null)
  const html = `
    <select id="xnm">
      <option value="2025-2026" selected>2025-2026</option>
      <option value="2026-2027">2026-2027</option>
    </select>
    <select id="xqm">
      <option value="1|秋冬" selected>秋冬</option>
      <option value="2|春夏">春夏</option>
    </select>
  `
  const resolved = h.backend.parseContextFromTimetableIndex(html, {
    xnm: "2026-2027",
    xqm: "2|春夏",
    xqmmc: "春夏"
  })
  assert.deepEqual(
    { ...resolved },
    { xnm: "2026-2027", xqm: "2|春夏", xqmmc: "春夏" }
  )
})

test("withZdbkSessionLock recovers cleanly after a rejected task", async () => {
  const h = harness(null)
  await assert.rejects(
    h.backend.withZdbkSessionLock(async () => {
      throw new Error("transient failure")
    }),
    /transient failure/
  )
  const recovered = await h.backend.withZdbkSessionLock(async () => "ok")
  assert.equal(recovered, "ok")
})
