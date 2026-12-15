export interface PanelFocusMap {
  readonly [mod: string]: boolean
}

export interface PanelFocusUpdate {
  readonly next: PanelFocusMap
  readonly changed: boolean
}

export const parsePanelFocus = (raw: string): PanelFocusMap => {
  const trimmed = raw.trim()

  if (!trimmed.startsWith("{")) return {}

  try {
    const parsed: PanelFocusMap | null = JSON.parse(trimmed)

    if (!parsed || Array.isArray(parsed)) return {}

    const out: { [mod: string]: boolean } = {}

    for (const [key, value] of Object.entries(parsed)) {
      if (value === true) out[key] = true
    }

    return out
  } catch {
    return {}
  }
}

export const updatePanelFocus = (current: PanelFocusMap, mod: string, focused: boolean): PanelFocusUpdate => {
  const prev = current[mod] === true

  if (prev === focused) return { next: current, changed: false }

  const next: { [key: string]: boolean } = {}

  for (const [key, value] of Object.entries(current)) {
    if (key !== mod && value === true) next[key] = true
  }

  if (focused) next[mod] = true

  return { next, changed: true }
}

export const anyPanelFocused = (map: PanelFocusMap): boolean => Object.values(map).some(Boolean)

export const isRecentClose = (closedAt: number, now: number, windowMs = 150): boolean =>
  closedAt > 0 && now >= closedAt && now - closedAt <= windowMs
