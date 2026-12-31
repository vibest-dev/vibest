import { SymbolView, type SymbolViewProps } from "expo-symbols"
import { type ColorValue, useWindowDimensions } from "react-native"

import { IOS } from "./platform.ts"
import { useTheme } from "./theme.ts"

export type IconName = SymbolViewProps["name"]

export const ICONS = {
  add: { ios: "plus", android: "add", web: "add" },
  agents: { ios: "sparkles.rectangle.stack", android: "smart_toy", web: "smart_toy" },
  answered: { ios: "checkmark.circle", android: "check_circle", web: "check_circle" },
  archive: { ios: "archivebox", android: "archive", web: "archive" },
  asleep: { ios: "moon.zzz", android: "bedtime", web: "bedtime" },
  attention: { ios: "bell", android: "notifications", web: "notifications" },
  automation: { ios: "clock", android: "schedule", web: "schedule" },
  branch: { ios: "arrow.triangle.branch", android: "account_tree", web: "account_tree" },
  camera: { ios: "camera", android: "photo_camera", web: "photo_camera" },
  chats: { ios: "bubble.left.and.bubble.right", android: "forum", web: "forum" },
  check: { ios: "checkmark", android: "check", web: "check" },
  checked: { ios: "checkmark.square", android: "check_box", web: "check_box" },
  chevron: { ios: "chevron.right", android: "chevron_right", web: "chevron_right" },
  chosen: { ios: "checkmark.circle.fill", android: "check_circle", web: "check_circle" },
  close: { ios: "xmark", android: "close", web: "close" },
  cloud: { ios: "cloud", android: "cloud", web: "cloud" },
  command: { ios: "terminal", android: "terminal", web: "terminal" },
  computer: { ios: "desktopcomputer", android: "computer", web: "computer" },
  copy: { ios: "doc.on.doc", android: "content_copy", web: "content_copy" },
  demo: { ios: "play.rectangle", android: "slideshow", web: "slideshow" },
  details: { ios: "info.circle", android: "info", web: "info" },
  devices: { ios: "ipad.and.iphone", android: "devices", web: "devices" },
  down: { ios: "arrow.down", android: "arrow_downward", web: "arrow_downward" },
  dropdown: { ios: "chevron.up.chevron.down", android: "arrow_drop_down", web: "arrow_drop_down" },
  edit: { ios: "pencil", android: "edit", web: "edit" },
  error: { ios: "exclamationmark.triangle", android: "error", web: "error" },
  file: { ios: "doc.text", android: "description", web: "description" },
  fold: { ios: "chevron.down", android: "keyboard_arrow_down", web: "keyboard_arrow_down" },
  helper: { ios: "arrow.turn.down.right", android: "subdirectory_arrow_right", web: "subdirectory_arrow_right" },
  hideList: { ios: "sidebar.left", android: "left_panel_close", web: "left_panel_close" },
  info: { ios: "info.circle", android: "info", web: "info" },
  issue: { ios: "circle.dashed", android: "radio_button_unchecked", web: "radio_button_unchecked" },
  laptop: { ios: "laptopcomputer", android: "laptop_mac", web: "laptop_mac" },
  layers: { ios: "square.stack.3d.up", android: "layers", web: "layers" },
  leave: { ios: "rectangle.portrait.and.arrow.right", android: "logout", web: "logout" },
  link: { ios: "arrow.up.right", android: "open_in_new", web: "open_in_new" },
  model: { ios: "cpu", android: "memory", web: "memory" },
  offline: { ios: "wifi.slash", android: "wifi_off", web: "wifi_off" },
  open: { ios: "circle", android: "radio_button_unchecked", web: "radio_button_unchecked" },
  pause: { ios: "pause.fill", android: "pause", web: "pause" },
  permission: { ios: "hand.raised", android: "pan_tool", web: "pan_tool" },
  photo: { ios: "photo", android: "image", web: "image" },
  plan: { ios: "list.bullet.clipboard", android: "assignment", web: "assignment" },
  play: { ios: "play.fill", android: "play_arrow", web: "play_arrow" },
  projects: { ios: "folder", android: "folder", web: "folder" },
  question: { ios: "questionmark.bubble", android: "contact_support", web: "contact_support" },
  retry: { ios: "arrow.clockwise", android: "refresh", web: "refresh" },
  search: { ios: "magnifyingglass", android: "search", web: "search" },
  send: { ios: "arrow.up", android: "arrow_upward", web: "arrow_upward" },
  role: { ios: "person.text.rectangle", android: "badge", web: "badge" },
  server: { ios: "server.rack", android: "dns", web: "dns" },
  settings: { ios: "gearshape", android: "settings", web: "settings" },
  showList: { ios: "sidebar.left", android: "left_panel_open", web: "left_panel_open" },
  signedOut: { ios: "person.crop.circle.badge.xmark", android: "no_accounts", web: "no_accounts" },
  stop: { ios: "stop.fill", android: "stop", web: "stop" },
  thought: { ios: "lightbulb", android: "lightbulb", web: "lightbulb" },
  todos: { ios: "list.bullet", android: "format_list_bulleted", web: "format_list_bulleted" },
  tool: { ios: "wrench.and.screwdriver", android: "build", web: "build" },
  unchecked: { ios: "square", android: "check_box_outline_blank", web: "check_box_outline_blank" },
  waiting: { ios: "clock", android: "schedule", web: "schedule" },
  web: { ios: "globe", android: "language", web: "language" },
} as const satisfies Record<string, IconName>

export function Icon({ name, size = 18, color }: { name: IconName; size?: number; color?: ColorValue }) {
  const theme = useTheme()
  const { fontScale } = useWindowDimensions()

  return (
    <SymbolView
      name={name}
      size={IOS ? size : size / fontScale}
      style={{ width: size, height: size }}
      tintColor={color ?? theme.mutedForeground}
    />
  )
}
