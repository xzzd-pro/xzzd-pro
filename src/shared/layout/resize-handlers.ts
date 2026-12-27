// lib/components/resize-handlers.ts

import { storage } from "@/lib/storage"

import type { LayoutState } from "../../types"
import { bindLayoutControl } from "./bindings"

const LAYOUT_STORAGE_KEY = "indexPageLayout"
// The summary bar's content (greeting, date, counts) needs this much; less would clip it.
const WELCOME_MIN_HEIGHT = 112

function isExtensionContextValid(): boolean {
  try {
    // Try to access chrome.runtime to check if context is valid
    return !!chrome.runtime?.id
  } catch {
    return false
  }
}

// Default layout state
const DEFAULT_LAYOUT: LayoutState = {
  leftHandleWidth: 100,
  rightHandleWidth: 100,
  welcomeCardHeight: 150,
  coursesCardFlex: 1,
  todoCardFlex: 1,
  sidebarCollapsed: false
}

async function saveLayoutState(state: Partial<LayoutState>): Promise<void> {
  try {
    const currentState =
      (await storage.get<LayoutState>(LAYOUT_STORAGE_KEY)) || DEFAULT_LAYOUT
    const newState = { ...currentState, ...state }
    await storage.set(LAYOUT_STORAGE_KEY, newState)
    console.log("XZZDPRO: Layout state saved", newState)
  } catch (error) {
    console.error("XZZDPRO: Failed to save layout state", error)
  }
}

async function loadLayoutState(): Promise<LayoutState> {
  const preloaded = (globalThis as any).__XZZDPRO_BOOTSTRAP__?.snapshot
    ?.indexPageLayout
  if (preloaded && typeof preloaded === "object") {
    return { ...DEFAULT_LAYOUT, ...preloaded }
  }
  try {
    const state = await storage.get<LayoutState>(LAYOUT_STORAGE_KEY)
    return state ? { ...DEFAULT_LAYOUT, ...state } : DEFAULT_LAYOUT
  } catch (error) {
    console.error("XZZDPRO: Failed to load layout state", error)
    return DEFAULT_LAYOUT
  }
}

/**
 * Restores the saved column widths of the home page grid.
 */
export async function applySavedLayout(): Promise<void> {
  if (!isExtensionContextValid()) {
    console.warn(
      "XZZDPRO: Extension context invalidated, skipping layout apply"
    )
    return
  }

  const state = await loadLayoutState()

  const mainGrid = document.querySelector(".xzzdpro-main") as HTMLElement
  const mainContentWrapper = document.querySelector(
    ".main-content-wrapper"
  ) as HTMLElement
  const handleLeft = document.querySelector(
    ".resize-handle-left"
  ) as HTMLElement
  const handleRight = document.querySelector(
    ".resize-handle-right"
  ) as HTMLElement
  if (mainGrid && handleLeft && handleRight) {
    mainGrid.style.gridTemplateColumns = `${state.leftHandleWidth}px 1fr ${state.rightHandleWidth}px`
    handleLeft.style.width = `${state.leftHandleWidth}px`
    handleRight.style.width = `${state.rightHandleWidth}px`
  }

  if (mainContentWrapper) {
    mainContentWrapper.style.gridTemplateRows = `${Math.max(WELCOME_MIN_HEIGHT, state.welcomeCardHeight)}px 12px 1fr`
    mainContentWrapper.style.gridTemplateColumns = `${state.coursesCardFlex}fr 12px ${state.todoCardFlex}fr`
  }

  console.log("XZZDPRO: Layout state applied", state)
}

/**
 * Makes the home page columns resizable by dragging and saves the widths.
 */
export function setupResizeHandlers(): void {
  if (!isExtensionContextValid()) {
    console.warn(
      "XZZDPRO: Extension context invalidated, skipping resize handlers setup"
    )
    return
  }

  const mainGrid = document.querySelector(".xzzdpro-main") as HTMLElement
  const mainContentWrapper = document.querySelector(
    ".main-content-wrapper"
  ) as HTMLElement

  if (!mainGrid) {
    console.warn(
      "XZZDPRO: .xzzdpro-main element not found, skipping resize handlers"
    )
    return
  }

  if (!mainContentWrapper) {
    console.warn(
      "XZZDPRO: .main-content-wrapper element not found, skipping resize handlers"
    )
    return
  }
  const binding = bindLayoutControl("layout-resize", mainContentWrapper)
  if (!binding) return
  const { signal } = binding
  binding.onCleanup(() => {
    document.body.style.cursor = ""
    document.body.style.userSelect = ""
  })

  // Handle resize-handle-left (adjusts left column width)
  const handleLeft = document.querySelector(
    ".resize-handle-left"
  ) as HTMLElement
  if (handleLeft) {
    let isResizingLeft = false
    let startX = 0
    let startWidth = 100

    handleLeft.addEventListener(
      "mousedown",
      (e: MouseEvent) => {
        isResizingLeft = true
        startX = e.clientX
        startWidth = handleLeft.offsetWidth
        document.body.style.cursor = "ew-resize"
        document.body.style.userSelect = "none"
        e.preventDefault()
      },
      { signal }
    )

    document.addEventListener(
      "mousemove",
      (e: MouseEvent) => {
        if (!isResizingLeft) return

        const deltaX = e.clientX - startX
        const newWidth = Math.max(50, Math.min(300, startWidth + deltaX))

        const currentRightWidth = handleRight?.offsetWidth || 100
        mainGrid.style.gridTemplateColumns = `${newWidth}px 1fr ${currentRightWidth}px`
        handleLeft.style.width = `${newWidth}px`
      },
      { signal }
    )

    document.addEventListener(
      "mouseup",
      () => {
        if (isResizingLeft) {
          isResizingLeft = false
          document.body.style.cursor = ""
          document.body.style.userSelect = ""

          saveLayoutState({ leftHandleWidth: handleLeft.offsetWidth })
        }
      },
      { signal }
    )
  }

  // Handle resize-handle-right (adjusts right column width)
  const handleRight = document.querySelector(
    ".resize-handle-right"
  ) as HTMLElement
  if (handleRight) {
    let isResizingRight = false
    let startX = 0
    let startWidth = 100

    handleRight.addEventListener(
      "mousedown",
      (e: MouseEvent) => {
        isResizingRight = true
        startX = e.clientX
        startWidth = handleRight.offsetWidth
        document.body.style.cursor = "ew-resize"
        document.body.style.userSelect = "none"
        e.preventDefault()
      },
      { signal }
    )

    document.addEventListener(
      "mousemove",
      (e: MouseEvent) => {
        if (!isResizingRight) return

        const deltaX = startX - e.clientX // Reversed for right handle
        const newWidth = Math.max(50, Math.min(300, startWidth + deltaX))

        const currentLeftWidth = handleLeft?.offsetWidth || 100
        mainGrid.style.gridTemplateColumns = `${currentLeftWidth}px 1fr ${newWidth}px`
        handleRight.style.width = `${newWidth}px`
      },
      { signal }
    )

    document.addEventListener(
      "mouseup",
      () => {
        if (isResizingRight) {
          isResizingRight = false
          document.body.style.cursor = ""
          document.body.style.userSelect = ""

          saveLayoutState({ rightHandleWidth: handleRight.offsetWidth })
        }
      },
      { signal }
    )
  }

  // Handle resize-handle-horizontal (adjusts welcome card height)
  const handleHorizontal = document.querySelector(
    ".resize-handle-horizontal"
  ) as HTMLElement
  if (handleHorizontal) {
    let isResizingHorizontal = false
    let startY = 0
    let startHeight = 0

    handleHorizontal.addEventListener(
      "mousedown",
      (e: MouseEvent) => {
        isResizingHorizontal = true
        startY = e.clientY
        const welcomeCard = document.querySelector(
          ".welcome-card"
        ) as HTMLElement
        startHeight = welcomeCard?.offsetHeight || 0
        document.body.style.cursor = "ns-resize"
        document.body.style.userSelect = "none"
        e.preventDefault()
      },
      { signal }
    )

    document.addEventListener(
      "mousemove",
      (e: MouseEvent) => {
        if (!isResizingHorizontal) return

        const deltaY = e.clientY - startY
        const newHeight = Math.max(WELCOME_MIN_HEIGHT, startHeight + deltaY)

        mainContentWrapper.style.gridTemplateRows = `${newHeight}px 12px 1fr`
      },
      { signal }
    )

    document.addEventListener(
      "mouseup",
      () => {
        if (isResizingHorizontal) {
          isResizingHorizontal = false
          document.body.style.cursor = ""
          document.body.style.userSelect = ""

          const welcomeCard = document.querySelector(
            ".welcome-card"
          ) as HTMLElement
          if (welcomeCard) {
            saveLayoutState({ welcomeCardHeight: welcomeCard.offsetHeight })
          }
        }
      },
      { signal }
    )
  }

  // Handle resize-handle-vertical (adjusts cards' width ratio)
  const handleVertical = document.querySelector(
    ".resize-handle-vertical"
  ) as HTMLElement
  if (handleVertical) {
    let isResizingVertical = false
    let startX = 0
    let startLeftFlex = 1
    let startRightFlex = 1

    handleVertical.addEventListener(
      "mousedown",
      (e: MouseEvent) => {
        isResizingVertical = true
        startX = e.clientX

        const currentColumns = window
          .getComputedStyle(mainContentWrapper)
          .gridTemplateColumns.split(" ")
        const leftWidth = parseFloat(currentColumns[0])
        const rightWidth = parseFloat(currentColumns[2])
        const totalWidth = leftWidth + rightWidth

        startLeftFlex = leftWidth / totalWidth
        startRightFlex = rightWidth / totalWidth

        document.body.style.cursor = "ew-resize"
        document.body.style.userSelect = "none"
        e.preventDefault()
      },
      { signal }
    )

    document.addEventListener(
      "mousemove",
      (e: MouseEvent) => {
        if (!isResizingVertical) return

        const deltaX = e.clientX - startX
        const containerWidth = mainContentWrapper.offsetWidth - 24 - 12 // Subtract padding and handle width
        const deltaRatio = deltaX / containerWidth

        let newLeftFlex = Math.max(
          0.2,
          Math.min(0.8, startLeftFlex + deltaRatio)
        )
        let newRightFlex = 1 - newLeftFlex

        mainContentWrapper.style.gridTemplateColumns = `${newLeftFlex}fr 12px ${newRightFlex}fr`
      },
      { signal }
    )

    document.addEventListener(
      "mouseup",
      () => {
        if (isResizingVertical) {
          isResizingVertical = false
          document.body.style.cursor = ""
          document.body.style.userSelect = ""

          const currentColumns = window
            .getComputedStyle(mainContentWrapper)
            .gridTemplateColumns.split(" ")
          const leftWidth = parseFloat(currentColumns[0])
          const rightWidth = parseFloat(currentColumns[2])
          const totalWidth = leftWidth + rightWidth

          saveLayoutState({
            coursesCardFlex: leftWidth / totalWidth,
            todoCardFlex: rightWidth / totalWidth
          })
        }
      },
      { signal }
    )
  }
}
