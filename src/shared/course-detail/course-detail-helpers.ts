// lib/course-detail-helpers.ts - Shared helpers for all course detail pages

import { escapeHtml } from "@/lib/html"
import { markPerf } from "@/lib/perf"
import { fetchWithSWR, recordActivityTypes } from "@/shared/api/cache"
import { getCurrentUserId } from "@/shared/api/current-user"
import { suppressAirChatbot } from "@/shared/content-scripts/page-lifecycle"

import {
  renderHeader,
  renderSidebarFooter,
  setupBackgroundPicker,
  setupHelpModal,
  setupSidebarToggle,
  setupThemeToggle
} from "../layout"
import { COURSE_DETAIL_ICONS } from "../layout/icons"

// Extract course ID from URL
/**
 * @returns The course id in the current URL path, or null.
 */
export function getCourseIdFromUrl(): string | null {
  const pathname = window.location.pathname
  const courseMatch = pathname.match(/\/course\/(\d+)/)
  return courseMatch ? courseMatch[1] : null
}

// Extract activity ID from URL hash
/**
 * @returns The activity id in the current URL hash (including exam links), or null.
 */
export function getActivityIdFromUrl(): string | null {
  const hash = window.location.hash
  const activityMatch = hash.match(/#\/(?:exam\/)?(\d+)/)
  return activityMatch ? activityMatch[1] : null
}

const COURSE_DETAIL_FRESH_MS = 30 * 60 * 1000
const COURSE_DETAIL_MAX_AGE_MS = 24 * 60 * 60 * 1000
const cachedCourseDetail = new Map<string, any>()

/**
 * Fetches `/api/courses/:courseId` once per page visit with inflight deduplication
 * and cross-page `chrome.storage.local` SWR so breadcrumb title loading and course
 * overview share a single request and benefit from hot cache across course tabs.
 */
export function fetchCourseDetailShared(courseId: string): Promise<any | null> {
  if (!courseId) return Promise.resolve(null)
  if (cachedCourseDetail.has(courseId)) {
    return Promise.resolve(cachedCourseDetail.get(courseId))
  }

  return fetchWithSWR<any>({
    scope: "public",
    key: `course:${courseId}`,
    freshMs: COURSE_DETAIL_FRESH_MS,
    maxAgeMs: COURSE_DETAIL_MAX_AGE_MS,
    tags: [`course:${courseId}`],
    fetcher: async () => {
      try {
        const response = await fetch(
          `https://courses.zju.edu.cn/api/courses/${courseId}`
        )
        if (!response.ok) return null
        const data = await response.json()
        if (data && typeof data === "object") {
          cachedCourseDetail.set(courseId, data)
          return data
        }
        return null
      } catch (error) {
        console.error("XZZDPRO: 获取课程详情时出错", error)
        return null
      }
    }
  }).then((data) => {
    if (data && typeof data === "object") {
      cachedCourseDetail.set(courseId, data)
    }
    return data
  })
}

/**
 * Fetches the name of the course in the current URL.
 * @returns The course name, or "课程" if it cannot be loaded.
 */
export async function getCourseName(
  courseIdOverride?: string
): Promise<string> {
  try {
    const courseId = courseIdOverride ?? getCourseIdFromUrl()
    if (!courseId) return "课程"
    const data = await fetchCourseDetailShared(courseId)
    return data?.display_name || data?.name || "课程"
  } catch (error) {
    console.error("XZZDPRO: 获取课程名称时出错", error)
    return "课程"
  }
}

/**
 * Returns the signed-in user's id (cached; see getCurrentUserId).
 * @returns The user id, or null if it cannot be determined.
 */
export async function getUserId(): Promise<string | null> {
  try {
    return await getCurrentUserId()
  } catch (error) {
    console.error("XZZDPRO: 获取用户ID失败", error)
    return null
  }
}

// Detect if activity is courseware or homework by checking API
/**
 * Tells whether an activity is homework or courseware by asking for its homework score.
 * @param activityId Activity id.
 * @param userId Current user id.
 * @returns The activity type, or "unknown" if the request fails.
 */
export async function detectActivityType(
  activityId: string,
  userId: string
): Promise<"courseware" | "homework" | "unknown"> {
  try {
    const response = await fetch(
      `https://courses.zju.edu.cn/api/activities/${activityId}/students/${userId}/homework-score`
    )

    const data = await response.json()

    // If returns "未找到资源" message, it's a courseware page
    const detected =
      data.message && data.message.includes("未找到资源")
        ? "courseware"
        : "homework"
    const courseId = getCourseIdFromUrl()
    if (courseId) {
      void recordActivityTypes(courseId, [{ activityId, type: detected }])
    }
    return detected
  } catch (error) {
    console.error("XZZDPRO: 检测活动类型时出错", error)
    return "unknown"
  }
}

/**
 * Render course detail sidebar with navigation items
 * @param courseId - The course ID
 * @param currentPage - The current active page
 * @returns HTML string for the sidebar
 */
export function renderCourseDetailSidebar(
  courseId: string,
  currentPage: string
): string {
  return `
    <nav class="xzzdpro-sidebar">
      <div class="sidebar-section">
        <ul class="sidebar-nav">
          <li class="nav-item ${currentPage === "overview" ? "active" : ""}">
            <a href="https://courses.zju.edu.cn/course/${courseId}/content#/" class="nav-link">
              <span class="nav-icon">${COURSE_DETAIL_ICONS.overview}</span>
              <span class="nav-text">课程概览</span>
            </a>
          </li>
          <li class="nav-item ${currentPage === "materials" ? "active" : ""}">
            <a href="https://courses.zju.edu.cn/course/${courseId}/courseware#/" class="nav-link">
              <span class="nav-icon">${COURSE_DETAIL_ICONS.courseware}</span>
              <span class="nav-text">课件下载</span>
            </a>
          </li>
          <li class="nav-item ${currentPage === "homework" ? "active" : ""}">
            <a href="https://courses.zju.edu.cn/course/${courseId}/homework#/" class="nav-link">
              <span class="nav-icon">${COURSE_DETAIL_ICONS.homework}</span>
              <span class="nav-text">作业提交</span>
            </a>
          </li>
          <li class="nav-item ${currentPage === "quiz" ? "active" : ""}">
            <a href="https://courses.zju.edu.cn/course/${courseId}/exam" class="nav-link">
              <span class="nav-icon">${COURSE_DETAIL_ICONS.quiz}</span>
              <span class="nav-text">小测</span>
            </a>
          </li>
          <li class="nav-item ${currentPage === "grades" ? "active" : ""}">
            <a href="https://courses.zju.edu.cn/course/${courseId}/score#/" class="nav-link">
              <span class="nav-icon">${COURSE_DETAIL_ICONS.grades}</span>
              <span class="nav-text">成绩</span>
            </a>
          </li>
          <li class="nav-item">
            <a href="https://courses.zju.edu.cn/user/courses#/" class="nav-link">
              <span class="nav-icon">${COURSE_DETAIL_ICONS.back}</span>
              <span class="nav-text">返回课程</span>
            </a>
          </li>
        </ul>
      </div>
      ${renderSidebarFooter()}
    </nav>
  `
}

/**
 * Render common page structure for course detail pages
 * @param courseId - The course ID
 * @param courseName - The course name
 * @param currentPage - The current active page
 * @param pageTitle - The page title
 * @param contentHtml - The main content HTML
 * @returns HTML string for the complete page
 */
export function renderCourseDetailPage(
  courseId: string,
  courseName: string,
  currentPage: string,
  pageTitle: string,
  contentHtml: string
): string {
  const header = renderHeader({ showUsername: false })
  const sidebar = renderCourseDetailSidebar(courseId, currentPage)
  const descriptions: Record<string, string> = {
    materials: "按章节浏览课程资料，预览或下载所需文件。",
    homework: "查看作业要求、提交记录与批改结果。",
    grades: "查看课程公布的成绩与各项学习记录。",
    overview: "了解课程信息、任课教师与课程介绍。"
  }

  return `
    ${header}
    ${sidebar}

    <main class="xzzdpro-main course-detail-main" id="main-grid">
      <div class="main-content-wrapper course-detail-content">
        <header class="course-detail-heading">
          <nav class="course-detail-breadcrumb" aria-label="当前位置">
            <a href="https://courses.zju.edu.cn/user/courses#/">我的课程</a>
            <span aria-hidden="true">/</span>
            <span class="course-detail-course-name">${escapeHtml(courseName)}</span>
          </nav>
          <h1>${escapeHtml(pageTitle)}</h1>
          ${descriptions[currentPage] ? `<p>${descriptions[currentPage]}</p>` : ""}
        </header>
        <div class="widget-card content-card course-detail-panel">
          <div class="content-section active">
            ${contentHtml}
          </div>
        </div>
      </div>
    </main>
  `
}

interface MountCourseDetailPageOptions {
  currentPage: string
  pageTitle: string
  contentHtml: string
  courseName?: string
}

interface MountedCourseDetailPage {
  courseId: string
  root: HTMLElement
  titleElement: HTMLElement | null
  contentSection: HTMLElement | null
  getMountPoint: (id: string) => HTMLElement | null
}

function setupCourseDetailLayout(): void {
  setupThemeToggle()
  setupHelpModal()
  setupBackgroundPicker()
  void setupSidebarToggle()
}

/**
 * Replaces a course detail page with the extension layout: header, sidebar, course navigation and the given content.
 * @param options Active navigation item, page title, initial content HTML and optional course name.
 * @returns The course id and content container, or null if the URL has no course id.
 */
export async function mountCourseDetailPage({
  currentPage,
  pageTitle,
  contentHtml,
  courseName
}: MountCourseDetailPageOptions): Promise<MountedCourseDetailPage | null> {
  suppressAirChatbot()

  const courseId = getCourseIdFromUrl()
  if (!courseId) {
    console.error("XZZDPRO: 无法提取课程ID")
    return null
  }

  document.body.innerHTML = ""
  const root = document.createElement("div")
  root.className = "xzzdpro-root xzzdpro"

  // Mount the page shell synchronously without blocking on `/api/courses/:id`.
  const initialCourseName =
    courseName ??
    cachedCourseDetail.get(courseId)?.display_name ??
    cachedCourseDetail.get(courseId)?.name ??
    "课程"

  root.innerHTML = renderCourseDetailPage(
    courseId,
    initialCourseName,
    currentPage,
    pageTitle,
    contentHtml
  )

  document.body.appendChild(root)
  document.body.classList.add("xzzdpro-body", "xzzdpro")

  setupCourseDetailLayout()
  markPerf(`course-${currentPage}`, "shell-mounted")

  const titleElement = root.querySelector<HTMLElement>(
    ".course-detail-course-name"
  )
  if (courseName === undefined && titleElement) {
    void getCourseName(courseId).then((resolvedName) => {
      if (titleElement.isConnected && resolvedName) {
        titleElement.textContent = resolvedName
      }
    })
  }

  return {
    courseId,
    root,
    titleElement,
    contentSection: document.querySelector(".content-section.active"),
    getMountPoint: (id: string) => document.getElementById(id)
  }
}

// Re-export setup functions from layoutHelpers for convenience
export {
  setupThemeToggle,
  setupHelpModal,
  setupBackgroundPicker,
  setupSidebarToggle
} from "../layout"
