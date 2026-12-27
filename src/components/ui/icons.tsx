/**
 * Lightweight local SVG icons derived from Lucide v0.563.0 (ISC / Feather MIT;
 * see licenses/Lucide-LICENSE.txt). Avoids bundling the full lucide-react
 * barrel (~389 KB per content script under Parcel 2.9.3).
 */

import * as React from "react"

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string
  strokeWidth?: number | string
}

export type LucideIcon = React.FC<IconProps>

type IconNode = ReadonlyArray<readonly [string, Record<string, string>]>

function createIcon(displayName: string, nodes: IconNode): LucideIcon {
  const Icon: LucideIcon = ({
    size = 24,
    strokeWidth = 2,
    className,
    children,
    ...rest
  }) => (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...rest}>
      {nodes.map(([tag, attrs], index) =>
        React.createElement(tag, { key: index, ...attrs })
      )}
      {children}
    </svg>
  )
  Icon.displayName = displayName
  return Icon
}

export const Check = createIcon("Check", [["path", { d: "M20 6 9 17l-5-5" }]])

export const ChevronDown = createIcon("ChevronDown", [
  ["path", { d: "m6 9 6 6 6-6" }]
])

export const Download = createIcon("Download", [
  ["path", { d: "M12 15V3" }],
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }],
  ["path", { d: "m7 10 5 5 5-5" }]
])

export const Eye = createIcon("Eye", [
  [
    "path",
    {
      d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"
    }
  ],
  ["circle", { cx: "12", cy: "12", r: "3" }]
])

export const FileDown = createIcon("FileDown", [
  [
    "path",
    {
      d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"
    }
  ],
  ["path", { d: "M14 2v5a1 1 0 0 0 1 1h5" }],
  ["path", { d: "M12 18v-6" }],
  ["path", { d: "m9 15 3 3 3-3" }]
])

export const FileText = createIcon("FileText", [
  [
    "path",
    {
      d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"
    }
  ],
  ["path", { d: "M14 2v5a1 1 0 0 0 1 1h5" }],
  ["path", { d: "M10 9H8" }],
  ["path", { d: "M16 13H8" }],
  ["path", { d: "M16 17H8" }]
])

export const Loader2 = createIcon("Loader2", [
  ["path", { d: "M21 12a9 9 0 1 1-6.219-8.56" }]
])

export const Search = createIcon("Search", [
  ["path", { d: "m21 21-4.34-4.34" }],
  ["circle", { cx: "11", cy: "11", r: "8" }]
])

export const Upload = createIcon("Upload", [
  ["path", { d: "M12 3v12" }],
  ["path", { d: "m17 8-5-5-5 5" }],
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }]
])

export const X = createIcon("X", [
  ["path", { d: "M18 6 6 18" }],
  ["path", { d: "m6 6 12 12" }]
])
