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

function loadCache() {
  const exports = {}
  vm.runInNewContext(compile("src/shared/api/cache.ts"), { exports })
  return exports
}

function loadMindmapEngine() {
  const exports = {}
  vm.runInNewContext(compile("src/assistant/components/mindmap-engine.ts"), {
    exports
  })
  return exports
}

function createMemoryAdapter() {
  const map = new Map()
  return {
    map,
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys]
      const out = {}
      for (const k of list) {
        if (map.has(k)) out[k] = map.get(k)
      }
      return out
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) map.set(k, v)
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys]
      for (const k of list) map.delete(k)
    }
  }
}

test("fetchWithSWR enforces account scoping, serves fresh/stale, and invalidates by tag", async () => {
  const cache = loadCache()
  const storage = createMemoryAdapter()
  let calls = 0

  const first = await cache.fetchWithSWR({
    scope: "user:A",
    key: "hw:100",
    freshMs: 60_000,
    maxAgeMs: 600_000,
    tags: ["homework"],
    storage,
    now: 1000,
    fetcher: async () => {
      calls++
      return { count: 1 }
    }
  })
  assert.equal(first.count, 1)
  assert.equal(calls, 1)

  // Same user within fresh window -> 0 fetches
  const second = await cache.fetchWithSWR({
    scope: "user:A",
    key: "hw:100",
    freshMs: 60_000,
    maxAgeMs: 600_000,
    storage,
    now: 20_000,
    fetcher: async () => {
      calls++
      return { count: 99 }
    }
  })
  assert.equal(second.count, 1)
  assert.equal(calls, 1)

  // Different user B must NOT see user A's cached data
  const userB = await cache.fetchWithSWR({
    scope: "user:B",
    key: "hw:100",
    freshMs: 60_000,
    maxAgeMs: 600_000,
    storage,
    now: 20_000,
    fetcher: async () => {
      calls++
      return { count: 2 }
    }
  })
  assert.equal(userB.count, 2)
  assert.equal(calls, 2)

  // Tag invalidation clears user A's homework cache without touching user B
  await cache.invalidateCacheByTag("user:A", "homework", storage)
  const afterInvalidate = await cache.fetchWithSWR({
    scope: "user:A",
    key: "hw:100",
    freshMs: 60_000,
    maxAgeMs: 600_000,
    storage,
    now: 25_000,
    fetcher: async () => {
      calls++
      return { count: 3 }
    }
  })
  assert.equal(afterInvalidate.count, 3)
  assert.equal(calls, 3)
})

test("Learning Activity Type Index persists and retrieves courseware/homework classifications", async () => {
  const cache = loadCache()
  const storage = createMemoryAdapter()
  await cache.recordActivityTypes(
    "42",
    [
      { activityId: 1001, type: "courseware" },
      { activityId: 1002, type: "homework" }
    ],
    storage,
    5000
  )
  assert.equal(
    await cache.getActivityTypeFromIndex("42", "1001", storage, 6000),
    "courseware"
  )
  assert.equal(
    await cache.getActivityTypeFromIndex("42", "1002", storage, 6000),
    "homework"
  )
  assert.equal(
    await cache.getActivityTypeFromIndex("42", "9999", storage, 6000),
    null
  )
})

test("parseMarkdownToMindmapTree parses nested headings/lists and strips raw HTML safely", () => {
  const engine = loadMindmapEngine()
  const md = [
    "# 信号与系统",
    "## 第一章 **基础概念**",
    "- 连续时间信号",
    "  - 单位阶跃 `u(t)`",
    "  - 冲激函数 <script>alert(1)</script>",
    "## 第二章 傅里叶变换",
    "1. 周期信号级数",
    "2. 非周期变换"
  ].join("\n")

  const tree = JSON.parse(JSON.stringify(engine.parseMarkdownToMindmapTree(md)))
  assert.equal(tree.content, "信号与系统")
  assert.equal(tree.children.length, 2)
  assert.equal(tree.children[0].content, "第一章 基础概念")
  assert.equal(tree.children[0].children[0].content, "连续时间信号")
  assert.equal(
    tree.children[0].children[0].children[0].content,
    "单位阶跃 u(t)"
  )
  assert.equal(
    tree.children[0].children[0].children[1].content,
    "冲激函数 alert(1)"
  )
  assert.equal(tree.children[1].children.length, 2)
})
