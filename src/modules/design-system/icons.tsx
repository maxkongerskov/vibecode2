// Custom icon set — 18 px grid, 1.5 px stroke, round caps (DIRECTION §8).
// No brand logos and no SF Symbols: file icons show the extension, not a vendor mark.
import type { ReactNode, SVGProps } from 'react'

export type IconName =
  | 'chat'
  | 'folder'
  | 'folder-open'
  | 'cpu'
  | 'search'
  | 'settings'
  | 'plus'
  | 'chevron-down'
  | 'chevron-right'
  | 'chevron-left'
  | 'arrow-up'
  | 'stop'
  | 'close'
  | 'check'
  | 'copy'
  | 'warning'
  | 'info'
  | 'git-branch'
  | 'command'
  | 'sidebar'
  | 'paperclip'
  | 'more'
  | 'menu'
  | 'sliders'
  | 'trash'
  | 'pencil'
  | 'download'
  | 'question'
  | 'shield'
  | 'terminal'
  | 'file'
  | 'eye'
  | 'eye-off'
  | 'focus'
  | 'bolt'
  | 'clock'
  | 'refresh'
  | 'external'
  | 'at'
  | 'pin'
  | 'hand'

const PATHS: Record<IconName, ReactNode> = {
  chat: <path d="M3.5 4.5h11A1.5 1.5 0 0 1 16 6v6a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 2.5v-2.5h-1A1.5 1.5 0 0 1 2 12V6a1.5 1.5 0 0 1 1.5-1.5Z" />,
  folder: <path d="M2.5 5.5A1.5 1.5 0 0 1 4 4h3l1.5 1.5H14A1.5 1.5 0 0 1 15.5 7v6A1.5 1.5 0 0 1 14 14.5H4A1.5 1.5 0 0 1 2.5 13V5.5Z" />,
  'folder-open': (
    <>
      <path d="M2.5 5.5A1.5 1.5 0 0 1 4 4h3l1.5 1.5H13A1.5 1.5 0 0 1 14.5 7v1" />
      <path d="M2.5 8h13.2l-1.4 5.2a1.5 1.5 0 0 1-1.45 1.1H4A1.5 1.5 0 0 1 2.5 13V8Z" />
    </>
  ),
  cpu: (
    <>
      <rect x="5" y="5" width="8" height="8" rx="1.5" />
      <path d="M7 2.5v2.5M11 2.5v2.5M7 13v2.5M11 13v2.5M2.5 7H5M2.5 11H5M13 7h2.5M13 11h2.5" />
    </>
  ),
  search: (
    <>
      <circle cx="8" cy="8" r="4.5" />
      <path d="m11.5 11.5 3.5 3.5" />
    </>
  ),
  settings: (
    <>
      <circle cx="9" cy="9" r="2" />
      <path d="M9 2.5v1.8M9 13.7v1.8M2.5 9h1.8M13.7 9h1.8M4.4 4.4l1.3 1.3M12.3 12.3l1.3 1.3M13.6 4.4l-1.3 1.3M5.7 12.3l-1.3 1.3" />
    </>
  ),
  plus: <path d="M9 3.5v11M3.5 9h11" />,
  'chevron-down': <path d="m4.5 7 4.5 4.5L13.5 7" />,
  'chevron-right': <path d="m7 4.5 4.5 4.5L7 13.5" />,
  'chevron-left': <path d="m11 4.5-4.5 4.5L11 13.5" />,
  'arrow-up': <path d="M9 14V4M4.5 8.5 9 4l4.5 4.5" />,
  stop: <rect x="4.5" y="4.5" width="9" height="9" rx="1.5" />,
  close: <path d="m4.5 4.5 9 9M13.5 4.5l-9 9" />,
  check: <path d="m3.5 9.5 3.5 3.5 7.5-8" />,
  copy: (
    <>
      <rect x="6.5" y="6.5" width="8" height="8" rx="1.5" />
      <path d="M11.5 6.5V5A1.5 1.5 0 0 0 10 3.5H5A1.5 1.5 0 0 0 3.5 5v5A1.5 1.5 0 0 0 5 11.5h1.5" />
    </>
  ),
  warning: (
    <>
      <path d="M9 3 16 15H2L9 3Z" />
      <path d="M9 7.5v3.5M9 13h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="9" cy="9" r="6.5" />
      <path d="M9 8v4M9 5.8h.01" />
    </>
  ),
  'git-branch': (
    <>
      <circle cx="5" cy="4.5" r="1.8" />
      <circle cx="5" cy="13.5" r="1.8" />
      <circle cx="13" cy="7.5" r="1.8" />
      <path d="M5 6.3v5.4M13 9.3c0 2-1.5 3-4 3.2H6.8" />
    </>
  ),
  command: <path d="M7 7V4.8a1.8 1.8 0 1 0-1.8 1.8H7Zm0 0h4m0 0V4.8a1.8 1.8 0 1 1 1.8 1.8H11Zm0 0v4m0 0h2.2a1.8 1.8 0 1 1-1.8 1.8V11Zm0 0H7m0 0v2.2A1.8 1.8 0 1 1 5.2 11H7Z" />,
  sidebar: (
    <>
      <rect x="2.5" y="3.5" width="13" height="11" rx="1.5" />
      <path d="M6.5 3.5v11" />
    </>
  ),
  paperclip: <path d="m13.5 8.5-5 5a3.2 3.2 0 0 1-4.5-4.5l5.5-5.5a2.1 2.1 0 0 1 3 3l-5.4 5.4a1 1 0 0 1-1.4-1.4l4.6-4.6" />,
  more: (
    <>
      <circle cx="4.5" cy="9" r="1" />
      <circle cx="9" cy="9" r="1" />
      <circle cx="13.5" cy="9" r="1" />
    </>
  ),
  sliders: (
    <>
      <path d="M3 5h4M11 5h4M3 9h7M14 9h1M3 13h2M9 13h6" />
      <circle cx="9" cy="5" r="1.5" />
      <circle cx="12" cy="9" r="1.5" />
      <circle cx="7" cy="13" r="1.5" />
    </>
  ),
  menu: <path d="M3.5 5h11M3.5 9h11M3.5 13h11" />,
  trash: <path d="M3.5 5h11M6 5V3.5h6V5M5 5l.7 9.2a1.3 1.3 0 0 0 1.3 1.3h4a1.3 1.3 0 0 0 1.3-1.3L13 5M7.5 8v4M10.5 8v4" />,
  pencil: <path d="M3.5 14.5 4 11.8l8.2-8.2a1.4 1.4 0 0 1 2 0l.2.2a1.4 1.4 0 0 1 0 2L6.2 14l-2.7.5ZM11 4.7l2.3 2.3" />,
  download: <path d="M9 3v8.5M5.5 8.5 9 12l3.5-3.5M3.5 15h11" />,
  question: (
    <>
      <circle cx="9" cy="9" r="6.5" />
      <path d="M6.9 7.2a2.1 2.1 0 1 1 3.3 1.8c-.8.5-1.2 1-1.2 1.9M9 13h.01" />
    </>
  ),
  shield: <path d="M9 2.5 14.5 4.5v4.3c0 3.3-2.2 5.6-5.5 6.7-3.3-1.1-5.5-3.4-5.5-6.7V4.5L9 2.5Z" />,
  terminal: (
    <>
      <rect x="2.5" y="4" width="13" height="10" rx="1.5" />
      <path d="m5.5 7 2.2 2-2.2 2M9.5 11h3" />
    </>
  ),
  file: <path d="M4.5 3.5h6l3 3v8H4.5v-11ZM10.5 3.5v3h3" />,
  eye: (
    <>
      <path d="M2 9c1.8-3.2 4.2-4.8 7-4.8S14.2 5.8 16 9c-1.8 3.2-4.2 4.8-7 4.8S3.8 12.2 2 9Z" />
      <circle cx="9" cy="9" r="2" />
    </>
  ),
  'eye-off': (
    <>
      <path d="M3 3l12 12M6.8 5.3C7.5 5 8.2 4.8 9 4.8c2.8 0 5.2 1.6 7 4.2-.6 1-1.3 1.9-2.1 2.6M3.9 6.8C3.3 7.5 2.6 8.3 2 9c1.8 3.2 4.2 4.8 7 4.8 1 0 2-.2 2.9-.6" />
    </>
  ),
  focus: (
    <>
      <path d="M3 6.5V4.5A1.5 1.5 0 0 1 4.5 3h2M11.5 3h2A1.5 1.5 0 0 1 15 4.5v2M15 11.5v2a1.5 1.5 0 0 1-1.5 1.5h-2M6.5 15h-2A1.5 1.5 0 0 1 3 13.5v-2" />
      <circle cx="9" cy="9" r="2.3" />
    </>
  ),
  bolt: <path d="M10 2 4 10h4.5L8 16l6-8h-4.5L10 2Z" />,
  clock: (
    <>
      <circle cx="9" cy="9" r="6.5" />
      <path d="M9 5.2V9l2.6 1.6" />
    </>
  ),
  refresh: <path d="M14.5 9a5.5 5.5 0 1 1-1.6-3.9M14.5 3.5v2.8h-2.8" />,
  external: <path d="M7 4H4.5A1.5 1.5 0 0 0 3 5.5v8A1.5 1.5 0 0 0 4.5 15h8a1.5 1.5 0 0 0 1.5-1.5V11M11 3h4v4M15 3l-6.5 6.5" />,
  pin: <path d="M6 2.5h6l-.8 4 2.3 2v1H9.8v4.5L9 15l-.8-1V9.5H4.5v-1l2.3-2L6 2.5Z" />,
  hand: <path d="M6.3 9.2V4.8a1.1 1.1 0 0 1 2.2 0v3.4M8.5 8.2V3.8a1.1 1.1 0 0 1 2.2 0v4.4M10.7 8.2V4.6a1.1 1.1 0 0 1 2.2 0v4.2M12.9 8.8v-.6a1.1 1.1 0 0 1 2.2 0v2.9c0 2.8-1.8 4.9-4.6 4.9H9.2c-1.4 0-2.4-.5-3.3-1.7L3.7 11a1.1 1.1 0 0 1 1.7-1.4l1 .9" />,
  at: (
    <>
      <circle cx="9" cy="9" r="2.5" />
      <path d="M11.5 9v.8a1.7 1.7 0 0 0 3.3-.4V9a5.8 5.8 0 1 0-2.3 4.6" />
    </>
  )
}

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName
  size?: number
}

export function Icon({ name, size = 18, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="vc-icon"
      {...rest}
    >
      {PATHS[name]}
    </svg>
  )
}
