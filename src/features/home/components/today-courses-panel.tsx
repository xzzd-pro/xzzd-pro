import * as React from "react"

import { CourseList, type TodayCourse } from "@/components/ui/course-list"

interface TodayCoursesPanelProps {
  courses: TodayCourse[]
  loading?: boolean
  /** Human-readable ZJU term & teaching week subtitle, e.g. "2026-2027 学年 · 冬学期 · 第 7 周". */
  termLabel?: string
  /** Calendar status banner (holiday / makeup / exam / vacation / estimated). */
  calendarNotice?: string
  /** Optional custom empty-state message when there are no courses today. */
  emptyMessage?: string
  /** Whether a manual or background SWR timetable refresh is currently running. */
  refreshing?: boolean
  /** Triggered when the user clicks the manual refresh button. */
  onRefresh?: () => void
  /** Shown under the list, e.g. last updated time or stale cache warning. */
  notice?: React.ReactNode
}

/**
 * Panel listing today's classes with ZJU academic-calendar context and manual refresh.
 */
export function TodayCoursesPanel({
  courses,
  loading = false,
  termLabel,
  calendarNotice,
  emptyMessage,
  refreshing = false,
  onRefresh,
  notice
}: TodayCoursesPanelProps) {
  return (
    <>
      {(termLabel || onRefresh) && (
        <div className="mb-2.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate font-medium !text-xs">
            {termLabel || ""}
          </span>
          {onRefresh && (
            <button
              type="button"
              disabled={refreshing || loading}
              onClick={onRefresh}
              title="从教务系统重新同步课表"
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/70 bg-background/60 px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50">
              <span aria-hidden="true" className="!text-xs">
                {refreshing ? "↻" : "↻"}
              </span>
              <span className="!text-xs">
                {refreshing ? "更新中..." : "刷新课表"}
              </span>
            </button>
          )}
        </div>
      )}
      {calendarNotice && (
        <div className="mb-2.5 rounded-md border border-primary/20 bg-primary/5 px-2.5 py-1.5 text-xs text-foreground/90">
          {calendarNotice}
        </div>
      )}
      <CourseList
        courses={courses}
        variant="today"
        loading={loading}
        emptyMessage={emptyMessage || "今天没有课哦 ~"}
      />
      {!loading && notice}
    </>
  )
}

export type { TodayCourse }
