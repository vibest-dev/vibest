import type { Program } from "herdr"

export interface HarnessVisual {
  readonly icon: string
  readonly tint: boolean
  readonly label: string
}

export const harnessTitle = (title: string, harness: HarnessVisual | null): string =>
  harness ? `${harness.label} · ${title}` : title

const STATIC_HARNESS_ICONS = new Map<string, HarnessVisual>([
  ["agy", { icon: "icons/antigravity.svg", tint: false, label: "Antigravity" }],
  ["antigravity", { icon: "icons/antigravity.svg", tint: false, label: "Antigravity" }],
  ["claude", { icon: "icons/claude.svg", tint: false, label: "Claude Code" }],
  ["codex", { icon: "icons/codex.svg", tint: true, label: "Codex" }],
  ["grok", { icon: "icons/grok.svg", tint: true, label: "Grok" }],
  ["pi", { icon: "icons/pi.svg", tint: true, label: "Pi" }],
  ["opencode", { icon: "icons/opencode.svg", tint: true, label: "OpenCode" }],
  ["gemini", { icon: "icons/gemini.svg", tint: false, label: "Gemini" }],
  ["amp", { icon: "icons/amp.svg", tint: false, label: "Amp" }],
  ["goose", { icon: "icons/goose.svg", tint: true, label: "Goose" }],
  ["kimi", { icon: "icons/kimi.svg", tint: true, label: "Kimi" }],
])

export const harnessVisual = (harness: string, known: readonly Program[]): HarnessVisual => {
  const key = harness.trim().toLowerCase()
  const matched = known.find((p) => p.key.toLowerCase() === key || p.name.toLowerCase() === key)

  if (matched?.icon) {
    return { icon: matched.icon, tint: matched.tint, label: matched.name || harness }
  }

  return STATIC_HARNESS_ICONS.get(key) ?? { icon: "icons/agent.svg", tint: true, label: harness }
}
