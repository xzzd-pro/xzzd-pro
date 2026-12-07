import * as React from "react"

import { CourseList, type TodayCourse } from "@/components/ui/course-list"

interface TodayCoursesPanelProps {
  courses: TodayCourse[]
  loading?: boolean
  /** Shown under the list, e.g. when the timetable is an old cached copy. */
  notice?: React.ReactNode
}

/**
 * Panel listing today's classes.
 * @param props Today's courses, loading flag and an optional notice.
 */
export function TodayCoursesPanel({
  courses,
  loading = false,
  notice
}: TodayCoursesPanelProps) {
  return (
    <>
      <CourseList
        courses={courses}
        variant="today"
        loading={loading}
        emptyMessage="今天没有课哦 ~"
      />
      {!loading && notice}
    </>
  )
}

export type { TodayCourse }
