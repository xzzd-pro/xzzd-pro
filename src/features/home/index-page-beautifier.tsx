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

function stripHtmlToText(raw: string): string {
  if (!raw) return ""
  const temp = document.createElement("div")
  temp.innerHTML = raw
  return (temp.textContent || temp.innerText || "")
    .replace(/\u00a0/g, " ")
    .trim()
}

function normalizeCourseName(raw: string): string {
  return stripHtmlToText(raw)
    .replace(/[\(\[\uFF08\u3010][^\)\]\uFF09\u3011]*[\)\]\uFF09\u3011]/g, "")
    .replace(/[._\-\s]/g, "")
    .toLowerCase()
}

function normalizeTeacherName(raw: string): string {
  return stripHtmlToText(raw)
    .replace(/[\u3001,\uFF0C\/.\s]/g, "")
    .toLowerCase()
}

function generateCourseUrlById(courseId: number): string {
  if (!courseId) return "#"
  return `https://courses.zju.edu.cn/course/${courseId}/content#/`
}

function generateCourseUrl(item: ApiCourseData): string {
  if (!item.id) {
    return "#"
  }
  return generateCourseUrlById(item.id)
}

function renderCoursesReact(
  container: HTMLElement,
  courses: TodayCourse[],
  loading: boolean = false,
  notice?: React.ReactNode
) {
  if (!coursesRoot) {
    coursesRoot = createRoot(container)
  }
  coursesRoot.render(
    <TodayCoursesPanel courses={courses} loading={loading} notice={notice} />
  )
}

function formatSavedAt(savedAt: number): string {
  const date = new Date(savedAt)
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
  return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`
}

// Shown under a cached timetable that could not be refreshed.
function renderStaleNotice(
  studentId: string,
  savedAt: number,
  reason: "login_required" | "error"
): React.ReactNode {
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      课表更新于 {formatSavedAt(savedAt)}
      {reason === "login_required" ? (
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

function stopLoginPolling() {
  if (pollingInterval) clearInterval(pollingInterval)
  pollingInterval = null
}

function loadAndRenderCourses(studentId: string, force = false): Promise<void> {
  if (pageSuspended) return Promise.resolve()
  if (pendingCourseLoad) return pendingCourseLoad
  const container = queryElement(".today-courses-card .courses-list-container")
  if (!container) return Promise.resolve()
  const binding = bindLayoutControl("homepage-courses", container)
  if (binding) {
    binding.onCleanup(() => {
      stopLoginPolling()
      pageGeneration++
    })
    window.addEventListener(
      "pagehide",
      () => {
        pageSuspended = true
        pageGeneration++
        stopLoginPolling()
      },
      { signal: binding.signal }
    )
    window.addEventListener(
      "pageshow",
      (event) => {
        pageSuspended = false
        if (event.persisted) {
          // Wait for the pre-navigation request to settle, then fetch fresh data.
          void (pendingCourseLoad || Promise.resolve()).then(() =>
            loadAndRenderCourses(studentId)
          )
        }
      },
      { signal: binding.signal }
    )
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

/**
 * Fetches the timetable (through the background script) and the course list in parallel, matches today's classes to courses, and renders them. On failure, shows the reason in the panel.
 * @param studentId Student id for the timetable.
 * @param generation Load counter; results of an older load are ignored.
 * @param force Ask the academic system even when a recent cached timetable exists.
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

  renderCoursesReact(container, [], true)

  // Parallel fetch: Background (ZDBK) and API (Courses)
  const [response, apiCourses] = await Promise.all([
    sendToBackground({
      name: "get-courses",
      body: { studentId, force }
    } as any).catch(() => ({
      status: "error",
      message: "课表连接已中断，请刷新页面重试。"
    })),
    fetchCoursesFromApi().catch((e) => {
      console.warn("XZZDPRO: Failed to fetch API courses", e)
      return [] as ApiCourseData[]
    })
  ])
  if (pageSuspended || generation !== pageGeneration || !container.isConnected)
    return

  console.log("XZZDPRO: Received response from background:", response)
  console.log("XZZDPRO: Background summary:", {
    xnm: response?.data?.xnm,
    xqm: response?.data?.xqm,
    kbListLength: Array.isArray(response?.data?.kbList)
      ? response.data.kbList.length
      : -1
  })
  console.log(
    "XZZDPRO: API courses count:",
    Array.isArray(apiCourses) ? apiCourses.length : -1
  )

  if (response && response.status === "ok" && response.data) {
    // Fresh data means the login worked: stop polling and close its tab.
    if (!response.stale) {
      stopLoginPolling()
      if (loginWindow && !loginWindow.closed) loginWindow.close()
      loginWindow = null
    }

    const kbList = response.data.kbList || []
    const today = new Date()
    // ZDBK uses 1=Monday, 7=Sunday. JS uses 0=Sunday, 1=Monday.
    const currentDay = today.getDay() || 7

    // Class to Time mapping
    const periodTimeMap: { [key: number]: string } = {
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

    // Helper to parse kcb string
    const parseKcb = (kcbStr: string) => {
      if (!kcbStr) return { name: "未知课程", teacher: "", location: "" }
      const parts = kcbStr
        .split(/<br\s*\/?>/i)
        .map((part) => stripHtmlToText(part))
        .map((part) => part.replace(/zwf.*$/i, "").trim())
        .filter(Boolean)
      const name = parts[0] || "未知课程"
      const teacher = parts[2] || parts[1] || ""
      const location = parts[3] || ""
      return { name, teacher, location }
    }

    const getCandidateCourseNames = (
      course: any,
      fallbackName: string
    ): string[] => {
      return [
        fallbackName,
        course?.kcmc,
        course?.course_name,
        course?.courseName,
        course?.kchmc
      ]
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim())
        .filter(Boolean)
    }

    const getNormalizedApiCourseNames = (course: ApiCourseData): string[] => {
      return Array.from(
        new Set(
          [course.name, course.display_name]
            .map(normalizeCourseName)
            .filter(Boolean)
        )
      )
    }

    const narrowMatchesByTeacher = (
      matches: ApiCourseData[],
      teacherName: string
    ): ApiCourseData[] => {
      const normalizedTeacher = normalizeTeacherName(teacherName)
      if (!normalizedTeacher) return matches

      const teacherMatches = matches.filter((apiCourse) =>
        (apiCourse.instructors || []).some((instructor) => {
          const apiTeacher = normalizeTeacherName(instructor.name)
          return (
            Boolean(apiTeacher) &&
            (normalizedTeacher.includes(apiTeacher) ||
              apiTeacher.includes(normalizedTeacher))
          )
        })
      )

      return teacherMatches.length > 0 ? teacherMatches : matches
    }

    const findMatchingApiCourse = (
      course: any,
      details: { name: string; teacher: string; location: string }
    ): ApiCourseData | null => {
      const zdbkNames = Array.from(
        new Set(
          getCandidateCourseNames(course, details.name)
            .map(normalizeCourseName)
            .filter(Boolean)
        )
      )

      if (zdbkNames.length === 0) return null

      const exactMatches = apiCourses.filter((apiCourse) => {
        const apiNames = getNormalizedApiCourseNames(apiCourse)
        return apiNames.some((apiName) => zdbkNames.includes(apiName))
      })

      const narrowedMatches = narrowMatchesByTeacher(
        exactMatches,
        details.teacher
      )
      if (narrowedMatches.length === 1) {
        return narrowedMatches[0]
      }

      if (exactMatches.length > 1) {
        console.debug(
          "XZZDPRO: Course link omitted because multiple courses match",
          {
            zdbkNames,
            teacher: details.teacher,
            candidateCourses: exactMatches.map((apiCourse) => ({
              id: apiCourse.id,
              name: apiCourse.name,
              displayName: apiCourse.display_name
            }))
          }
        )
      }

      return null
    }

    const apiCourseIdSet = new Set(apiCourses.map((course) => course.id))
    const getDirectCourseId = (course: any): number | null => {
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
        if (Number.isInteger(id) && id > 0 && apiCourseIdSet.has(id)) {
          return id
        }
      }

      return null
    }

    // Filter courses for today
    let rawCourses = kbList
      .filter((course: any) => {
        return course.xqj == currentDay
      })
      .map((course: any) => {
        const details = parseKcb(course.kcb)
        const startPeriod = parseInt(course.djj)
        const duration = parseInt(course.skcd)
        const endPeriod = startPeriod + duration - 1

        let link = "#"
        if (apiCourses && Array.isArray(apiCourses)) {
          const directCourseId = getDirectCourseId(course)
          if (directCourseId) {
            link = generateCourseUrlById(directCourseId)
          } else {
            const matched = findMatchingApiCourse(course, details)
            if (matched) {
              link = generateCourseUrl(matched)
            }
          }
        }

        return {
          ...course,
          parsedName: details.name,
          parsedTeacher: details.teacher,
          parsedLocation: details.location,
          startPeriod: startPeriod,
          endPeriod: endPeriod,
          link: link
        }
      })
      .sort((a: any, b: any) => {
        return a.startPeriod - b.startPeriod
      })

    // Merge consecutive courses
    const mergedCourses: any[] = []
    if (rawCourses.length > 0) {
      let current = rawCourses[0]
      for (let i = 1; i < rawCourses.length; i++) {
        const next = rawCourses[i]
        if (
          current.parsedName === next.parsedName &&
          current.parsedLocation === next.parsedLocation &&
          current.endPeriod + 1 === next.startPeriod
        ) {
          current.endPeriod = next.endPeriod
        } else {
          mergedCourses.push(current)
          current = next
        }
      }
      mergedCourses.push(current)
    }

    // Format for display
    const todayCourses: TodayCourse[] = mergedCourses.map((course: any) => {
      const startPeriod = course.startPeriod
      const endPeriod = course.endPeriod
      const periodStr =
        startPeriod === endPeriod
          ? `${startPeriod}`
          : `${startPeriod}-${endPeriod}`

      let timeRange = ""
      if (periodTimeMap[startPeriod] && periodTimeMap[endPeriod]) {
        const startTime = periodTimeMap[startPeriod].split("-")[0]
        const endTime = periodTimeMap[endPeriod].split("-")[1]
        timeRange = `${startTime}-${endTime}`
      } else {
        timeRange = "时间未知"
      }

      return {
        parsedName: course.parsedName,
        parsedTeacher: course.parsedTeacher,
        parsedLocation: course.parsedLocation,
        periodStr,
        timeRange,
        link: course.link
      }
    })

    console.log(`XZZDPRO: Rendering ${todayCourses.length} courses`)
    renderCoursesReact(
      container,
      todayCourses,
      false,
      response.stale
        ? renderStaleNotice(studentId, response.savedAt, response.stale)
        : undefined
    )
    setSummaryStat(document, "courses", todayCourses.length)
  } else if (response && response.status === "login_required") {
    // Unmount React root if exists, then render login prompt
    if (coursesRoot) {
      coursesRoot.unmount()
      coursesRoot = null
    }

    // The login page opens only when the user asks for it.
    renderLoginPrompt(container, studentId)
    setSummaryStat(document, "courses", null)
  } else {
    stopLoginPolling()
    if (coursesRoot) {
      coursesRoot.unmount()
      coursesRoot = null
    }
    container.innerHTML = `
      <p>无法获取课程数据。</p>
      <pre style="font-size:10px;overflow:auto;max-height:100px"></pre>
    `
    // Display the actionable reason as text, without embedding response HTML.
    const detail = container.querySelector("pre")
    if (detail) detail.textContent = response?.message || "请稍后重试。"
    setSummaryStat(document, "courses", null)
  }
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
  await setupSidebarToggle()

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
