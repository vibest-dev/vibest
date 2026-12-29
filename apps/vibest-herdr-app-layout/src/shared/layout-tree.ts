export interface LayoutNode {
  readonly id?: string
  readonly hidden?: boolean
  readonly active?: string
  readonly padding?: number | readonly number[]
  readonly size?: { readonly px?: number; readonly weight?: number }
  readonly traffic_lights?: readonly number[]
  readonly terminal_padding?: readonly number[]
  readonly content?: {
    readonly pane?: { readonly border?: { readonly width?: number }; readonly header?: { readonly height?: number } }
  }
  readonly children?: readonly LayoutNode[]
}

export const MAIN = "main"
export const PROJECT_HOME = "project-home"
export const RIGHT_STACK = "right-stack"
export const RIGHT_PANEL = "right-panel"
export const RIGHT_CARD = "right-card"
export const QUESTION_CARD = "question-card"
export const WORKSPACE = "workspace"

export const findNode = (node: LayoutNode | undefined, id: string): LayoutNode | undefined => {
  if (node?.id === id) return node

  for (const child of node?.children ?? []) {
    const found = findNode(child, id)

    if (found) return found
  }

  return undefined
}

export const layoutSteps = (
  root: LayoutNode | undefined,
  view: string,
  project: Readonly<Record<string, string>>,
): { stack: string; child: string }[] => {
  const changed = ([stack, child]: readonly [string, string]) =>
    findNode(root, stack)?.active === child ? [] : [{ stack, child }]

  const switched = changed([WORKSPACE, view])

  return switched.length > 0 || view !== "project-view" ? switched : Object.entries(project).flatMap(changed)
}

export type PanelMode = "split" | "panel" | "chat" | "hidden"

export const panelMode = (root: LayoutNode | undefined): PanelMode => {
  if (findNode(root, "workspace-main")?.hidden) return "panel"
  const chat = findNode(root, "chat-tabs")

  if (chat && !chat.hidden) return "chat"

  return findNode(root, RIGHT_PANEL)?.hidden ? "hidden" : "split"
}

export const toggledPanelMode = (mode: PanelMode): PanelMode =>
  mode === "split" || mode === "panel" ? "hidden" : "split"

export const panelVisibility = (mode: PanelMode) => ({
  "workspace-main": mode !== "panel",
  "chat-tabs": mode === "chat",
  [RIGHT_PANEL]: mode === "split" || mode === "panel",
})
