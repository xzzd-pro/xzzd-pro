import * as React from "react"

import { Button } from "@/components/ui/button"
import { Download, Loader2 } from "@/components/ui/icons"
import type { ProcessedCoursewareSection } from "@/types"

import { CoursewareFileItem } from "./courseware-file-item"

interface CoursewareContentProps {
  section: ProcessedCoursewareSection
  downloading?: boolean
  downloadDisabled?: boolean
  downloadProgress?: string
  highlightedFileId?: number | null
  selectedFileIds?: ReadonlySet<number>
  onFileSelectionChange?: (fileId: number, selected: boolean) => void
  onDownloadSection?: () => void
}

/**
 * Files of one courseware section with selection checkboxes and a section download button.
 * @param props The section, download state and progress, selected file ids, and selection and download callbacks.
 */
export function CoursewareContent({
  section,
  downloading = false,
  downloadDisabled = false,
  downloadProgress,
  highlightedFileId = null,
  selectedFileIds,
  onFileSelectionChange,
  onDownloadSection
}: CoursewareContentProps) {
  const downloadableCount = section.files.filter(
    (file) => file.canDownload
  ).length

  return (
    <div className="flex flex-col divide-y divide-border/50">
      {section.files.length > 0 ? (
        <>
          {onDownloadSection && (
            <div className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="text-sm text-muted-foreground">
                可下载 {downloadableCount} 个文件
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="bg-transparent"
                disabled={
                  downloadDisabled || downloading || downloadableCount === 0
                }
                onClick={onDownloadSection}>
                {downloading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                <span>
                  {downloading ? downloadProgress || "打包中..." : "下载本章"}
                </span>
              </Button>
            </div>
          )}
          {section.files.map((file) => (
            <CoursewareFileItem
              key={file.id}
              file={file}
              isHighlighted={highlightedFileId === file.id}
              isSelected={selectedFileIds?.has(file.id) ?? false}
              onSelectedChange={onFileSelectionChange}
            />
          ))}
        </>
      ) : (
        <p className="text-muted-foreground text-sm py-4">该章节暂无课件</p>
      )}
    </div>
  )
}
