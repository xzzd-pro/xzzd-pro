import type { PlasmoCSConfig } from "plasmo"

import { coursewareBeautifier } from "@/features/courseware/courseware-beautifier"
import { homeworkBeautifier } from "@/features/homework/homework-beautifier"
import { getActivityTypeFromIndex } from "@/shared/api/cache"
import { createBeautifierInjector } from "@/shared/content-scripts/create-beautifier-injector"
import {
  detectActivityType,
  getActivityIdFromUrl,
  getCourseIdFromUrl,
  getUserId
} from "@/shared/course-detail/course-detail-helpers"

export const config: PlasmoCSConfig = {
  matches: ["https://courses.zju.edu.cn/course/*/learning-activity*"],
  exclude_matches: [
    "https://courses.zju.edu.cn/course/*/learning-activity#/exam*"
  ],
  css: ["../styles/global.css", "../styles/course-detail.css"],
  run_at: "document_end"
}

// Match patterns do not include the URL hash (#...), so `exclude_matches` cannot
// reliably exclude `#/exam/...` routes. Preemptively disable our hiding CSS on
// exam routes to avoid blank pages.
if (window.location.hash.startsWith("#/exam")) {
  document.body?.classList.add("xzzdpro-disabled")
}

const LearningActivityPageInjector = createBeautifierInjector({
  pageName: "learning activity page",
  shouldSkip: () => {
    if (window.location.hash.startsWith("#/exam")) {
      console.log(
        "XZZDPRO: exam route detected, skipping learning-activity beautification"
      )
      document.body?.classList.add("xzzdpro-disabled")
      return true
    }

    return false
  },
  beautify: async () => {
    const courseId = getCourseIdFromUrl()
    const activityId = getActivityIdFromUrl()

    if (!activityId) {
      console.error("XZZDPRO: 无法提取活动ID")
      return
    }

    // Fast path: check cross-page Learning Activity Type Index to skip serial getUserId + detectActivityType!
    let activityType: "courseware" | "homework" | "unknown" | null = courseId
      ? await getActivityTypeFromIndex(courseId, activityId)
      : null

    if (!activityType) {
      const userId = await getUserId()
      if (!userId) {
        console.error("XZZDPRO: 无法获取用户ID")
        return
      }
      activityType = await detectActivityType(activityId, userId)
    }

    console.log("XZZDPRO: 检测到活动类型:", activityType)

    if (activityType === "courseware") {
      await coursewareBeautifier()
    } else if (activityType === "homework") {
      await homeworkBeautifier()
    } else {
      console.error("XZZDPRO: 未知的活动类型")
    }
  }
})

export default LearningActivityPageInjector
