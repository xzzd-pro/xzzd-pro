// lib/indexPageBeautifier

import * as React from "react"
import { createRoot, type Root } from "react-dom/client"

import { sendToBackground } from "@plasmohq/messaging"

import { setupAssistantNavigation } from "@/assistant/sidebar/navigation"
import {
  TodayCoursesPanel,
  type TodayCourse
} from "@/features/home/components/today-courses-panel"
import { TodoPanel, type TodoItem } from "@/features/home/components/todo-panel"
import {
  countDeadlines,
  renderQuote,
  renderSummaryHeading,
  setSummaryStat,
  setupQuoteRotation
} from "@/features/home/home-summary"
import { filterTodayCourses } from "@/lib/timetable-filter"
import {
  formatShanghaiDate,
  formatTeachingContextLabel,
  getTeachingContext,
  type TeachingContext
} from "@/lib/zju-calendar"
import {
  createMyCoursesPayload,
  fetchMyCoursesResponse
} from "@/shared/api/my-courses-api"
import {
  fetchTodos,
  TODO_TYPE_NAMES,
  todoActivityUrl
} from "@/shared/api/todos"
import { suppressAirChatbot } from "@/shared/content-scripts/page-lifecycle"
import {
  renderHeader,
  renderSidebar,
  setupBackgroundPicker,
  setupHelpModal,
  setupSidebarToggle,
  setupThemeToggle
} from "@/shared/layout"
import { bindLayoutControl } from "@/shared/layout/bindings"
import {
  applySavedLayout,
  setupResizeHandlers
} from "@/shared/layout/resize-handlers"
import type { ApiCourseData, ApiTodoData } from "@/types"

const queryElement = (selector: string): HTMLElement | null =>
  document.querySelector(selector)

function formatDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}.${month}.${day}`
}

/* get courses api */
async function fetchCoursesFromApi(): Promise<ApiCourseData[]> {
  try {
    const payload = createMyCoursesPayload({
      // Do not hardcode semester_id, otherwise links break after term switch.
      semester_id: [],
      status: ["ongoing", "notStarted", "closed"],
      keyword: "",
      classify_type: "recently_started",
      display_studio_list: false
    })

    const response = await fetchMyCoursesResponse(payload)

    if (!response.ok) {
      console.error("XZZDPRO: 课程API请求失败", response.status)
      return []
    }

    const data = await response.json()

    if (data.courses && Array.isArray(data.courses)) {
      return data.courses
    }

    console.warn("XZZDPRO: 未找到预期的课程数据结构", data)
    return []
  } catch (error) {
    console.error("XZZDPRO: 课程网络请求出错", error)
    return []
  }
}

// State for login flow
const LOGIN_POLL_INTERVAL_MS = 5000
let loginWindow: Window | null = null
let pollingInterval: NodeJS.Timeout | null = null

// React roots for component mounting
let coursesRoot: Root | null = null
let todosRoot: Root | null = null

// Cached view state for SWR updates, API link enrichment, and midnight rollover
let lastTimetableData: { kbList?: any[]; xnm?: string; xqm?: string } | null =
  null
let lastSavedAt: number | undefined
let lastApiCourses: ApiCourseData[] = []
let lastDateKey: string | null = null

function formatSavedAt(savedAt: number): string {
  const date = new Date(savedAt)
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
  return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`
}

function getEmptyMessageForContext(context: TeachingContext): string {
  if (context.dayKind === "holiday") return "今日放假，好好休息吧 ~"
  if (context.dayKind === "vacation") return "假期愉快，暂无常规课程 ~"
  if (context.dayKind === "exam") return "考试周加油，请留意具体考试安排 ~"
  return "今天没有课哦 ~"
}

function renderCoursesReact(
  container: HTMLElement,
  options: {
    courses: TodayCourse[]
    loading?: boolean
    refreshing?: boolean
    studentId: string
    context: TeachingContext
    notice?: React.ReactNode
  }
) {
  if (!coursesRoot) {
    coursesRoot = createRoot(container)
  }
  coursesRoot.render(
    <TodayCoursesPanel
      courses={options.courses}
      loading={options.loading ?? false}
      termLabel={formatTeachingContextLabel(options.context)}
      calendarNotice={options.context.notice}
      emptyMessage={getEmptyMessageForContext(options.context)}
      refreshing={options.refreshing ?? false}
      onRefresh={() => {
        void loadAndRenderCourses(options.studentId, true)
      }}
      notice={options.notice}
    />
  )
}

// Shown under a cached timetable that could not be refreshed or is refreshing in background.
function renderFooterNotice(options: {
  studentId: string
  savedAt?: number
  stale?: "login_required" | "error"
  refreshing?: boolean
}): React.ReactNode {
  const { studentId, savedAt, stale, refreshing } = options
  if (stale) {
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        {savedAt ? `课表更新于 ${formatSavedAt(savedAt)}` : "正在展示缓存课表"}
        {stale === "login_required" ? (
          <>
            ，教务网登录已失效。
            <button
              type="button"
              className="ml-1 text-primary underline-offset-2 hover:underline"
              onClick={() => startLogin(studentId)}>
              登录更新
            </button>
          </>
        ) : (
          "，暂时无法连接教务网。"
        )}
      </p>
    )
  }

  if (refreshing && savedAt) {
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        课表更新于 {formatSavedAt(savedAt)}，正在后台同步最新课表...
      </p>
    )
  }

  if (savedAt) {
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        课表同步于 {formatSavedAt(savedAt)}
      </p>
    )
  }

  return undefined
}

/**
 * Opens the academic system's login page and refreshes the timetable every
 * few seconds until it loads or the login tab is closed.
 * @param studentId Student id for the timetable.
 */
function startLogin(studentId: string) {
  if (!loginWindow || loginWindow.closed) {
    loginWindow = window.open(
      "https://zdbk.zju.edu.cn/jwglxt/xtgl/login_slogin.html",
      "_blank"
    )
  }
  if (pollingInterval) return
  // Each poll can fan out into several ZDBK requests; keep it slow and
  // skip it while the tab is in the background to avoid 901 rejections.
  pollingInterval = setInterval(() => {
    if (document.hidden) return
    // One last attempt after the login tab is closed, then stop.
    if (!loginWindow || loginWindow.closed) stopLoginPolling()
    loadAndRenderCourses(studentId, true)
  }, LOGIN_POLL_INTERVAL_MS)
}

// Render login prompt (fallback HTML for login flow)
function renderLoginPrompt(container: HTMLElement, studentId: string) {
  container.innerHTML = `
    <div style="text-align: center; padding: 10px;">
      <p>需要登录教务系统</p>
      <button id="login-btn" class="login-btn" style="
        display: inline-block;
        background: #1890ff;
        color: white;
        padding: 6px 12px;
        border-radius: 4px;
        border: none;
        cursor: pointer;
        margin-top: 5px;
        font-size: 12px;
      ">去登录</button>
      <p style="font-size:10px;color:hsl(var(--muted-foreground));margin-top:5px">登录成功后页面将自动刷新</p>
    </div>
  `

  const btn = container.querySelector("#login-btn")
  if (btn) {
    ;(btn as HTMLElement).onclick = () => startLogin(studentId)
  }
}

let pendingCourseLoad: Promise<void> | null = null
let pageSuspended = false
let pageGeneration = 0
let midnightTimer: ReturnType<typeof setTimeout> | null = null

function stopLoginPolling() {
  if (pollingInterval) clearInterval(pollingInterval)
  pollingInterval = null
}

function clearMidnightTimer() {
  if (midnightTimer !== null && typeof clearTimeout === "function") {
    clearTimeout(midnightTimer)
  }
  midnightTimer = null
}

function msUntilNextShanghaiMidnight(nowMs = Date.now()): number {
  const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000
  const DAY_MS = 24 * 60 * 60 * 1000
  const shanghaiMs = nowMs + SHANGHAI_OFFSET_MS
  const elapsedToday = ((shanghaiMs % DAY_MS) + DAY_MS) % DAY_MS
  return Math.max(1000, DAY_MS - elapsedToday + 1000)
}

function renderTimetableSnapshot(
  container: HTMLElement,
  studentId: string,
  data: { kbList?: any[] },
  options: {
    savedAt?: number
    stale?: "login_required" | "error"
    refreshing?: boolean
    apiCourses: ApiCourseData[]
  }
) {
  const context = getTeachingContext(new Date())
  lastDateKey = context.date
  const filtered = filterTodayCourses(
    data.kbList || [],
    context,
    options.apiCourses
  )
  const todayCourses: TodayCourse[] = filtered.map((course) => ({
    parsedName: course.parsedName,
    parsedTeacher: course.parsedTeacher,
    parsedLocation: course.parsedLocation,
    periodStr: course.periodStr,
    timeRange: course.timeRange,
    link: course.link
  }))

  console.log(`XZZDPRO: Rendering ${todayCourses.length} courses`)
  renderCoursesReact(container, {
    courses: todayCourses,
    loading: false,
    refreshing: options.refreshing ?? false,
    studentId,
    context,
    notice: renderFooterNotice({
      studentId,
      savedAt: options.savedAt,
      stale: options.stale,
      refreshing: options.refreshing
    })
  })
  setSummaryStat(document, "courses", todayCourses.length)
}

function loadAndRenderCourses(studentId: string, force = false): Promise<void> {
  if (pageSuspended) return Promise.resolve()
  if (pendingCourseLoad) return pendingCourseLoad
  const container = queryElement(".today-courses-card .courses-list-container")
  if (!container) return Promise.resolve()
  const binding = bindLayoutControl("homepage-courses", container)
  if (binding) {
    const refreshIfDayRolledOver = () => {
      if (pageSuspended || !container.isConnected) return
      const currentDateKey = formatShanghaiDate(new Date())
      if (lastDateKey && currentDateKey !== lastDateKey && lastTimetableData) {
        renderTimetableSnapshot(container, studentId, lastTimetableData, {
          savedAt: lastSavedAt,
          apiCourses: lastApiCourses
        })
        void loadAndRenderCourses(studentId)
      }
    }
    const scheduleMidnightRollover = () => {
      clearMidnightTimer()
      if (typeof setTimeout !== "function") return
      midnightTimer = setTimeout(() => {
        refreshIfDayRolledOver()
        scheduleMidnightRollover()
      }, msUntilNextShanghaiMidnight())
    }
    scheduleMidnightRollover()

    binding.onCleanup(() => {
      stopLoginPolling()
      clearMidnightTimer()
      pageGeneration++
    })
    window.addEventListener(
      "pagehide",
      () => {
        pageSuspended = true
        pageGeneration++
        stopLoginPolling()
        clearMidnightTimer()
      },
      { signal: binding.signal }
    )
    window.addEventListener(
      "pageshow",
      (event) => {
        pageSuspended = false
        scheduleMidnightRollover()
        if (event.persisted) {
          // Wait for the pre-navigation request to settle, then fetch fresh data.
          void (pendingCourseLoad || Promise.resolve()).then(() =>
            loadAndRenderCourses(studentId)
          )
        }
      },
      { signal: binding.signal }
    )
    if (typeof document.addEventListener === "function") {
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.hidden) return
          refreshIfDayRolledOver()
        },
        { signal: binding.signal }
      )
    }
  }
  pendingCourseLoad = loadAndRenderCoursesOnce(studentId, pageGeneration, force)
    .catch((error) => {
      if (!pageSuspended && container.isConnected) {
        console.error("XZZDPRO: Failed to render timetable", error)
      }
    })
    .finally(() => {
      pendingCourseLoad = null
    })
  return pendingCourseLoad
}

function sendTimetableRequest(body: {
  studentId: string
  force?: boolean
  mode: "cache-only" | "refresh" | "auto"
}) {
  return sendToBackground({
    name: "get-courses",
    body
  } as any).catch(() => ({
    status: "error",
    message: "课表连接已中断，请刷新页面重试。"
  }))
}

/**
 * Fetches the timetable using Stale-While-Revalidate (SWR):
 * 1. On normal load, reads cache immediately (`cache-only`) without blocking on `my-courses` or ZDBK.
 * 2. If cache is stale (`needsRefresh`), renders cached classes immediately and silently revalidates in background.
 * 3. `my-courses` loads in parallel and enriches links/mini-term disambiguation as soon as it arrives.
 */
async function loadAndRenderCoursesOnce(
  studentId: string,
  generation: number,
  force = false
) {
  console.log("XZZDPRO: Starting course data fetch...")

  const container = queryElement(".today-courses-card .courses-list-container")
  if (!container) {
    console.error("XZZDPRO: Could not find courses container!")
    return
  }

  const isStaleGeneration = () =>
    pageSuspended || generation !== pageGeneration || !container.isConnected

  const initialContext = getTeachingContext(new Date())
  if (force && lastTimetableData) {
    // Keep existing courses visible during manual refresh instead of flashing skeleton.
    renderTimetableSnapshot(container, studentId, lastTimetableData, {
      savedAt: lastSavedAt,
      refreshing: true,
      apiCourses: lastApiCourses
    })
  } else {
    renderCoursesReact(container, {
      courses: [],
      loading: true,
      refreshing: force,
      studentId,
      context: initialContext
    })
  }

  // Start API course fetch in parallel; never block displaying cached timetable on it.
  let currentRefreshState = false
  let currentStaleReason: "login_required" | "error" | undefined
  void fetchCoursesFromApi()
    .catch((e) => {
      console.warn("XZZDPRO: Failed to fetch API courses", e)
      return [] as ApiCourseData[]
    })
    .then((courses) => {
      if (Array.isArray(courses)) {
        lastApiCourses = courses
      }
      if (!isStaleGeneration() && lastTimetableData && courses.length > 0) {
        renderTimetableSnapshot(container, studentId, lastTimetableData, {
          savedAt: lastSavedAt,
          stale: currentStaleReason,
          refreshing: currentRefreshState,
          apiCourses: lastApiCourses
        })
      }
    })

  const applyResponse = (
    response: any,
    options: { refreshing?: boolean } = {}
  ) => {
    if (isStaleGeneration()) return
    currentRefreshState = options.refreshing ?? false

    if (response && response.status === "ok" && response.data) {
      // Fresh data means the login worked: stop polling and close its tab.
      if (!response.stale && !response.needsRefresh) {
        stopLoginPolling()
        if (loginWindow && !loginWindow.closed) loginWindow.close()
        loginWindow = null
      }

      lastTimetableData = response.data
      lastSavedAt = response.savedAt
      currentStaleReason = response.stale

      renderTimetableSnapshot(container, studentId, response.data, {
        savedAt: response.savedAt,
        stale: response.stale,
        refreshing: currentRefreshState,
        apiCourses: lastApiCourses
      })
      return
    }

    if (response && response.status === "login_required") {
      if (coursesRoot) {
        coursesRoot.unmount()
        coursesRoot = null
      }
      lastTimetableData = null
      renderLoginPrompt(container, studentId)
      setSummaryStat(document, "courses", null)
      return
    }

    stopLoginPolling()
    if (coursesRoot) {
      coursesRoot.unmount()
      coursesRoot = null
    }
    lastTimetableData = null
    container.innerHTML = `
      <p>无法获取课程数据。</p>
      <pre style="font-size:10px;overflow:auto;max-height:100px"></pre>
    `
    // Display the actionable reason as text, without embedding response HTML.
    const detail = container.querySelector("pre")
    if (detail) detail.textContent = response?.message || "请稍后重试。"
    setSummaryStat(document, "courses", null)
  }

  if (force) {
    const response = await sendTimetableRequest({
      studentId,
      force: true,
      mode: "refresh"
    })
    applyResponse(response)
    return
  }

  // SWR Step 1: fast local cache read
  const cacheResponse = await sendTimetableRequest({
    studentId,
    mode: "cache-only"
  })
  if (isStaleGeneration()) return

  if (cacheResponse && cacheResponse.status === "miss") {
    // Cache miss: fetch fresh timetable from background
    const freshResponse = await sendTimetableRequest({
      studentId,
      mode: "refresh"
    })
    applyResponse(freshResponse)
    return
  }

  if (
    cacheResponse &&
    cacheResponse.status === "ok" &&
    cacheResponse.needsRefresh
  ) {
    // Stale cache hit: display immediately, then revalidate in background
    applyResponse(cacheResponse, { refreshing: true })
    const refreshed = await sendTimetableRequest({
      studentId,
      mode: "refresh"
    })
    applyResponse(refreshed, { refreshing: false })
    return
  }

  // Fresh cache hit, login_required, or error
  applyResponse(cacheResponse)
}

function renderTodosReact(
  container: HTMLElement,
  todos: TodoItem[],
  loading: boolean = false
) {
  if (!todosRoot) {
    todosRoot = createRoot(container)
  }
  todosRoot.render(<TodoPanel todos={todos} loading={loading} />)
}

async function loadAndRenderTodos() {
  const container = queryElement(".todo-list-container")
  if (!container) return

  renderTodosReact(container, [], true)

  let fetchedTodos: ApiTodoData[] | null = null
  try {
    fetchedTodos = await fetchTodos()
  } catch (e) {
    console.warn("XZZDPRO: 获取待办异常", e)
  }
  const rawTodos = fetchedTodos ?? []

  const today = new Date()

  const todos: TodoItem[] = rawTodos
    .map((item) => {
      const title = item.title || "未知任务"
      const typeName = TODO_TYPE_NAMES[item.type] || item.type
      const courseName = item.course_name || ""
      const linkUrl = todoActivityUrl(item)

      let daysLeft: number | null = null
      let deadlineText = "无截止日期"
      if (item.end_time) {
        const deadlineDate = new Date(item.end_time)
        if (!isNaN(deadlineDate.getTime())) {
          deadlineText = formatDate(deadlineDate)
          const diffTime = deadlineDate.getTime() - today.getTime()
          daysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24))
        }
      }
      return {
        title,
        type: typeName,
        courseName,
        deadline: deadlineText,
        daysLeft,
        link: linkUrl
      }
    })
    .sort((a, b) => {
      if (a.daysLeft === null && b.daysLeft === null) return 0
      if (a.daysLeft === null) return 1
      if (b.daysLeft === null) return -1
      return a.daysLeft - b.daysLeft
    })

  renderTodosReact(container, todos, false)

  const counts =
    fetchedTodos === null
      ? null
      : countDeadlines(todos.map((todo) => todo.daysLeft))
  setSummaryStat(document, "dueSoon", counts?.dueSoon ?? null)
  setSummaryStat(document, "overdue", counts?.overdue ?? null)
}

// main function
/**
 * Replaces the home page with the extension layout: summary bar, today's classes and to-dos.
 */
export async function indexPageBeautifier(): Promise<void> {
  console.log("XZZDPRO: 准备接管主页...")

  const usernameElement = queryElement("#userCurrentName")
  const username = usernameElement?.textContent?.trim() ?? ""

  const userNoElement = queryElement(".user-no")
  const studentId = userNoElement?.textContent?.trim() ?? ""
  console.log("XZZDPRO: Found student ID:", studentId)

  suppressAirChatbot()

  const today = new Date()

  document.body.innerHTML = ""
  const root = document.createElement("div")
  root.className = "xzzdpro-root xzzdpro"

  root.innerHTML = `
    ${renderHeader({ username, showUsername: true })}

    ${renderSidebar({ currentPage: "home" })}

    <main class="xzzdpro-main" id="main-grid">
      <div class="resize-handle resize-handle-left" data-direction="left"></div>
      <div class="main-content-wrapper">
        <section class="widget-card welcome-card home-summary">
          ${renderSummaryHeading(today)}
          ${renderQuote()}
        </section>
        <div class="resize-handle resize-handle-horizontal" data-direction="horizontal"></div>
        <div class="widget-card today-courses-card">
          <h2>今日课程</h2>
          <div class="courses-list-container"></div>
        </div>
        <div class="resize-handle resize-handle-vertical" data-direction="vertical"></div>
        <div class="widget-card todo-card">
          <h2>待办事项</h2>
          <div class="todo-list-container"></div>
        </div>
      </div>
      <div class="resize-handle resize-handle-right" data-direction="right"></div>
    </main>
  `

  document.body.appendChild(root)
  document.body.classList.add("xzzdpro-body", "xzzdpro")

  console.log("XZZDPRO: 主页接管完成！")

  setupThemeToggle()
  setupHelpModal()
  setupQuoteRotation(root)
  setupBackgroundPicker()
  setupAssistantNavigation()
  void setupSidebarToggle()

  console.log("XZZDPRO: 页面骨架渲染完成，开始异步加载数据...")

  loadAndRenderCourses(studentId)
  loadAndRenderTodos()

  // Use requestAnimationFrame to ensure DOM is ready
  requestAnimationFrame(() => {
    void applySavedLayout()
    setupResizeHandlers()
    console.log("XZZDPRO: 拖拽功能已初始化")
  })
}
