/**
 * Zero-dependency, Shadow-DOM-native interactive SVG mindmap engine.
 * Replaces `markmap-lib` + `markmap-view` (~1.8-2.1 MB including 190+ highlight.js
 * languages, prismjs, and cheerio) with ~8 KB of pure TypeScript & SVG.
 */

export interface MindmapTreeNode {
  content: string
  payload?: {
    fold?: number
    [key: string]: unknown
  }
  children: MindmapTreeNode[]
}

export interface MindmapViewOptions {
  zoom?: boolean
  pan?: boolean
}

export interface MindmapViewInstance {
  state: { data: MindmapTreeNode }
  fit: () => void
  renderData: (nextRoot?: MindmapTreeNode) => void
  destroy: () => void
}

const SVG_NS = "http://www.w3.org/2000/svg"
const BRANCH_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4"
]

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Parses Markdown headings (`#`..`######`) and indented bullet/numbered lists
 * into a clean hierarchical `MindmapTreeNode` tree.
 */
export function parseMarkdownToMindmapTree(markdown: string): MindmapTreeNode {
  const lines = String(markdown || "")
    .replace(/\r\n/g, "\n")
    .split("\n")

  const virtualRoot: MindmapTreeNode = {
    content: "",
    payload: { fold: 0 },
    children: []
  }

  type StackEntry = { node: MindmapTreeNode; level: number }
  const headingStack: StackEntry[] = [{ node: virtualRoot, level: 0 }]
  let listStack: StackEntry[] = []

  const getActiveHeadingNode = (): MindmapTreeNode =>
    headingStack[headingStack.length - 1].node

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue

    // Heading: # .. ######
    const headingMatch = rawLine.match(/^\s*(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      const level = headingMatch[1].length
      const content = stripInlineMarkdown(headingMatch[2])
      if (!content) continue

      while (
        headingStack.length > 1 &&
        headingStack[headingStack.length - 1].level >= level
      ) {
        headingStack.pop()
      }

      const node: MindmapTreeNode = {
        content,
        payload: { fold: 0 },
        children: []
      }
      headingStack[headingStack.length - 1].node.children.push(node)
      headingStack.push({ node, level })
      listStack = []
      continue
    }

    // Bullet or numbered list item
    const listMatch = rawLine.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(.+)$/)
    if (listMatch) {
      const indent = listMatch[1].replace(/\t/g, "  ").length
      const content = stripInlineMarkdown(listMatch[2])
      if (!content) continue

      while (
        listStack.length > 0 &&
        listStack[listStack.length - 1].level >= indent
      ) {
        listStack.pop()
      }

      const parent =
        listStack.length > 0
          ? listStack[listStack.length - 1].node
          : getActiveHeadingNode()

      const node: MindmapTreeNode = {
        content,
        payload: { fold: 0 },
        children: []
      }
      parent.children.push(node)
      listStack.push({ node, level: indent })
      continue
    }

    // Fallback plain text line under current section
    const plain = stripInlineMarkdown(rawLine)
    if (!plain) continue
    const parent =
      listStack.length > 0
        ? listStack[listStack.length - 1].node
        : getActiveHeadingNode()
    parent.children.push({
      content: plain,
      payload: { fold: 0 },
      children: []
    })
  }

  if (virtualRoot.children.length === 1) {
    return virtualRoot.children[0]
  }
  if (virtualRoot.children.length > 1) {
    return {
      content: "学习导图",
      payload: { fold: 0 },
      children: virtualRoot.children
    }
  }
  return {
    content: stripInlineMarkdown(markdown) || "学习导图",
    payload: { fold: 0 },
    children: []
  }
}

interface LayoutNode {
  data: MindmapTreeNode
  depth: number
  branchColor: string
  lines: string[]
  width: number
  height: number
  x: number
  y: number
  subtreeHeight: number
  folded: boolean
  totalChildren: number
  children: LayoutNode[]
}

function charDisplayUnits(ch: string): number {
  const code = ch.codePointAt(0) || 0
  if (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0xff00 && code <= 0xffef)
  ) {
    return 1.05
  }
  return 0.58
}

function wrapTextLines(text: string, maxUnits: number): string[] {
  const clean = text.trim() || " "
  const lines: string[] = []
  let current = ""
  let units = 0

  for (const ch of Array.from(clean)) {
    const u = charDisplayUnits(ch)
    if (units + u > maxUnits && current.length > 0) {
      lines.push(current.trimEnd())
      current = ch === " " ? "" : ch
      units = ch === " " ? 0 : u
    } else {
      current += ch
      units += u
    }
  }
  if (current) lines.push(current)
  return lines.length > 0 ? lines : [clean]
}

function measureLineWidth(line: string, fontSize: number): number {
  let units = 0
  for (const ch of Array.from(line)) {
    units += charDisplayUnits(ch)
  }
  return Math.ceil(units * fontSize)
}

function buildLayoutTree(
  node: MindmapTreeNode,
  depth: number,
  color: string
): LayoutNode {
  const fontSize = depth === 0 ? 15 : depth === 1 ? 13.5 : 12.5
  const maxUnits = depth === 0 ? 20 : 24
  const lines = wrapTextLines(node.content || "", maxUnits)
  const textWidth = Math.max(
    44,
    ...lines.map((line) => measureLineWidth(line, fontSize))
  )
  const padX = depth === 0 ? 24 : 16
  const lineHeight = Math.round(fontSize * 1.42)
  const width = textWidth + padX
  const height = Math.max(
    28,
    lines.length * lineHeight + (depth === 0 ? 14 : 8)
  )
  const folded = depth > 0 && Boolean(node.payload?.fold)
  const rawChildren = node.children || []
  const visibleChildren = folded
    ? []
    : rawChildren.map((child, idx) =>
        buildLayoutTree(
          child,
          depth + 1,
          depth === 0 ? BRANCH_COLORS[idx % BRANCH_COLORS.length] : color
        )
      )

  const VERTICAL_GAP = 14
  const childrenHeight =
    visibleChildren.length > 0
      ? visibleChildren.reduce((sum, child) => sum + child.subtreeHeight, 0) +
        VERTICAL_GAP * (visibleChildren.length - 1)
      : 0

  return {
    data: node,
    depth,
    branchColor: color,
    lines,
    width,
    height,
    x: 0,
    y: 0,
    subtreeHeight: Math.max(height, childrenHeight),
    folded,
    totalChildren: rawChildren.length,
    children: visibleChildren
  }
}

function positionLayoutTree(node: LayoutNode, x: number, topY: number): void {
  const HORIZONTAL_GAP = 54
  const VERTICAL_GAP = 14
  node.x = x
  node.y = topY + node.subtreeHeight / 2

  if (node.children.length === 0) return

  const totalChildrenHeight =
    node.children.reduce((sum, child) => sum + child.subtreeHeight, 0) +
    VERTICAL_GAP * (node.children.length - 1)
  let cursorY = node.y - totalChildrenHeight / 2
  const childX = x + node.width + HORIZONTAL_GAP

  for (const child of node.children) {
    positionLayoutTree(child, childX, cursorY)
    cursorY += child.subtreeHeight + VERTICAL_GAP
  }
}

function computeBounds(root: LayoutNode): {
  minX: number
  minY: number
  maxX: number
  maxY: number
} {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  const visit = (n: LayoutNode) => {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y - n.height / 2)
    maxX = Math.max(maxX, n.x + n.width + (n.totalChildren > 0 ? 18 : 0))
    maxY = Math.max(maxY, n.y + n.height / 2)
    for (const child of n.children) visit(child)
  }
  visit(root)

  return {
    minX: Number.isFinite(minX) ? minX : 0,
    minY: Number.isFinite(minY) ? minY : 0,
    maxX: Number.isFinite(maxX) ? maxX : 200,
    maxY: Number.isFinite(maxY) ? maxY : 100
  }
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {}
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v))
  }
  return el
}

/**
 * Mounts an interactive, zoomable, pannable, foldable SVG mindmap inside `svg`.
 */
export function createMindmapView(
  svg: SVGSVGElement,
  initialRoot: MindmapTreeNode,
  options: MindmapViewOptions = {}
): MindmapViewInstance {
  const enableZoom = options.zoom !== false
  const enablePan = options.pan !== false

  const state = { data: initialRoot }
  let scale = 1
  let tx = 24
  let ty = 24
  let bounds = { minX: 0, minY: 0, maxX: 200, maxY: 100 }

  svg.innerHTML = ""
  svg.style.touchAction = "none"
  svg.style.userSelect = "none"
  svg.style.cursor = enablePan ? "grab" : "default"

  const viewport = svgEl("g", { class: "xzzd-mindmap-viewport" })
  svg.appendChild(viewport)

  const applyTransform = () => {
    viewport.setAttribute(
      "transform",
      `translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) scale(${scale.toFixed(4)})`
    )
  }

  const draw = (nextRoot?: MindmapTreeNode) => {
    if (nextRoot) state.data = nextRoot
    viewport.innerHTML = ""

    const layoutRoot = buildLayoutTree(state.data, 0, BRANCH_COLORS[0])
    positionLayoutTree(layoutRoot, 0, 0)
    bounds = computeBounds(layoutRoot)

    const linksLayer = svgEl("g", { class: "xzzd-mindmap-links" })
    const nodesLayer = svgEl("g", { class: "xzzd-mindmap-nodes" })
    viewport.appendChild(linksLayer)
    viewport.appendChild(nodesLayer)

    const renderNode = (node: LayoutNode) => {
      const startX = node.x + node.width
      const startY = node.depth === 0 ? node.y : node.y + node.height / 2 - 2

      // Draw links to visible children
      for (const child of node.children) {
        const endX = child.x
        const endY = child.y + child.height / 2 - 2
        const midX = (startX + endX) / 2
        const path = svgEl("path", {
          class: "markmap-link",
          d: `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`,
          fill: "none",
          stroke: child.branchColor,
          "stroke-width": child.depth === 1 ? 2.4 : 1.7,
          "stroke-linecap": "round"
        })
        linksLayer.appendChild(path)
      }

      const group = svgEl("g", {
        class: "markmap-node",
        transform: `translate(${node.x}, ${node.y - node.height / 2})`
      })

      const fontSize = node.depth === 0 ? 15 : node.depth === 1 ? 13.5 : 12.5
      const lineHeight = Math.round(fontSize * 1.42)

      if (node.depth === 0) {
        group.appendChild(
          svgEl("rect", {
            x: 0,
            y: 0,
            width: node.width,
            height: node.height,
            rx: 10,
            ry: 10,
            fill: "var(--accent, #2563eb)",
            opacity: "0.95"
          })
        )
      } else {
        // Underline bar matching Markmap's clean horizontal aesthetic
        group.appendChild(
          svgEl("line", {
            x1: 0,
            y1: node.height - 2,
            x2: node.width,
            y2: node.height - 2,
            stroke: node.branchColor,
            "stroke-width": node.depth === 1 ? 2.2 : 1.5,
            "stroke-linecap": "round"
          })
        )
      }

      const textEl = svgEl("text", {
        x: node.depth === 0 ? 12 : 6,
        y: (node.depth === 0 ? 7 : 3) + fontSize,
        fill: node.depth === 0 ? "#ffffff" : "currentColor",
        "font-size": fontSize,
        "font-weight": node.depth <= 1 ? "600" : "400",
        "font-family": "inherit"
      })
      node.lines.forEach((line, index) => {
        const tspan = svgEl("tspan", {
          x: node.depth === 0 ? 12 : 6,
          dy: index === 0 ? 0 : lineHeight
        })
        tspan.textContent = line
        textEl.appendChild(tspan)
      })
      group.appendChild(textEl)

      // Interactive fold/expand circle for nodes with children
      if (node.totalChildren > 0 && node.depth > 0) {
        const circle = svgEl("circle", {
          cx: node.width,
          cy: node.height - 2,
          r: 5.5,
          fill: node.folded ? node.branchColor : "var(--bg-surface, #ffffff)",
          stroke: node.branchColor,
          "stroke-width": 1.8,
          style: "cursor:pointer"
        })
        circle.addEventListener("click", (event) => {
          event.stopPropagation()
          const currentFold = Boolean(node.data.payload?.fold)
          node.data.payload = {
            ...(node.data.payload || {}),
            fold: currentFold ? 0 : 1
          }
          draw()
        })
        group.appendChild(circle)

        if (node.folded) {
          const badge = svgEl("text", {
            x: node.width + 10,
            y: node.height + 1,
            fill: node.branchColor,
            "font-size": 10.5,
            "font-weight": "600"
          })
          badge.textContent = `+${node.totalChildren}`
          group.appendChild(badge)
        }
      }

      nodesLayer.appendChild(group)
      for (const child of node.children) renderNode(child)
    }

    renderNode(layoutRoot)
    applyTransform()
  }

  const fit = () => {
    const rect = svg.getBoundingClientRect()
    const viewW = rect.width > 20 ? rect.width : svg.clientWidth || 640
    const viewH = rect.height > 20 ? rect.height : svg.clientHeight || 420
    const padding = 28
    const contentW = Math.max(1, bounds.maxX - bounds.minX)
    const contentH = Math.max(1, bounds.maxY - bounds.minY)
    const fitScale = Math.min(
      1.35,
      Math.max(
        0.25,
        Math.min(
          (viewW - padding * 2) / contentW,
          (viewH - padding * 2) / contentH
        )
      )
    )
    scale = fitScale
    tx = (viewW - contentW * scale) / 2 - bounds.minX * scale
    ty = (viewH - contentH * scale) / 2 - bounds.minY * scale
    applyTransform()
  }

  // Zoom & pan handlers
  const handleWheel = (event: WheelEvent) => {
    if (!enableZoom) return
    event.preventDefault()
    const rect = svg.getBoundingClientRect()
    const pointerX = event.clientX - rect.left
    const pointerY = event.clientY - rect.top
    const factor = event.deltaY < 0 ? 1.12 : 0.89
    const nextScale = Math.min(3, Math.max(0.25, scale * factor))
    const ratio = nextScale / scale
    tx = pointerX - (pointerX - tx) * ratio
    ty = pointerY - (pointerY - ty) * ratio
    scale = nextScale
    applyTransform()
  }

  let dragging = false
  let lastX = 0
  let lastY = 0
  const handlePointerDown = (event: PointerEvent) => {
    if (!enablePan || event.button !== 0) return
    if ((event.target as Element | null)?.tagName === "circle") return
    dragging = true
    lastX = event.clientX
    lastY = event.clientY
    svg.style.cursor = "grabbing"
    try {
      svg.setPointerCapture(event.pointerId)
    } catch {
      // Ignore capture errors in synthetic events.
    }
  }
  const handlePointerMove = (event: PointerEvent) => {
    if (!dragging) return
    tx += event.clientX - lastX
    ty += event.clientY - lastY
    lastX = event.clientX
    lastY = event.clientY
    applyTransform()
  }
  const handlePointerUp = (event: PointerEvent) => {
    if (!dragging) return
    dragging = false
    svg.style.cursor = enablePan ? "grab" : "default"
    try {
      svg.releasePointerCapture(event.pointerId)
    } catch {
      // Ignore release errors.
    }
  }

  svg.addEventListener("wheel", handleWheel, { passive: false })
  svg.addEventListener("pointerdown", handlePointerDown)
  svg.addEventListener("pointermove", handlePointerMove)
  svg.addEventListener("pointerup", handlePointerUp)
  svg.addEventListener("pointercancel", handlePointerUp)

  draw(initialRoot)

  return {
    state,
    fit,
    renderData: draw,
    destroy: () => {
      svg.removeEventListener("wheel", handleWheel)
      svg.removeEventListener("pointerdown", handlePointerDown)
      svg.removeEventListener("pointermove", handlePointerMove)
      svg.removeEventListener("pointerup", handlePointerUp)
      svg.removeEventListener("pointercancel", handlePointerUp)
      svg.innerHTML = ""
    }
  }
}
