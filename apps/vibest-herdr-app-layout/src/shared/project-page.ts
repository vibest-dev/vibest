import type { PaneInfo, SpaceInfo, TabInfo } from "herdr"

import { PROJECT_HOME } from "./layout-tree.ts"
import type { ProjectGroup } from "./project-groups.ts"
import type { EnvironmentPlace, SessionRef } from "./vibest-model.ts"

export interface StartPlace extends EnvironmentPlace {
  readonly projectId: string
  readonly directory: string
}

export interface StartRequest {
  readonly key: string
  readonly label: string
  readonly fresh: boolean
  readonly places: readonly StartPlace[]
  readonly environmentId: string
  readonly launched: SessionRef | null
  readonly attempt?: number
}

export type MainChild = "terminals" | "start" | typeof PROJECT_HOME

interface PageTarget {
  readonly key: string
  readonly start: StartRequest | null
  readonly child: MainChild
}

interface CloseActions {
  setStart(request: null): void
  restore(group: ProjectGroup): void
  overview(group: ProjectGroup): void
}

export const closeStartPage = (
  groups: readonly ProjectGroup[],
  start: StartRequest | null,
  actions: CloseActions,
): void => {
  const group = groups.find((g) => g.key === start?.key)

  if (!group) return

  if (group.tops.length > 0) return actions.restore(group)

  actions.setStart(null)
  actions.overview(group)
}

interface PageSpace extends Pick<SpaceInfo, "id" | "active"> {
  readonly tabs: readonly Pick<TabInfo, "id" | "active" | "name">[]
}

export type PagePane = Pick<PaneInfo, "tab" | "pane" | "mod" | "terminal">

export type PageTab =
  | { readonly tab: string; readonly space: string; readonly before: readonly string[]; readonly name: string }
  | { readonly tab: string; readonly pane: string }

interface PageHost {
  readonly slot: { get(): PageTab | null; set(tab: PageTab | null): void }
  panes(): readonly PagePane[]
  run(command: "tab.new" | "tab.close" | "tab.rename", args: Record<string, string>): void
}

const START_MOD = "vibest-start"

const singleStartPane = (panes: readonly PagePane[], tab: string): string | null => {
  const here = panes.filter((p) => p.tab === tab)
  const pane = here[0]

  return here.length === 1 && pane?.mod === START_MOD && pane.terminal === null ? pane.pane : null
}

export class ProjectPage {
  private readonly host: PageHost

  constructor(host: PageHost) {
    this.host = host
  }

  private owns(current: PageTab): boolean {
    return "pane" in current && singleStartPane(this.host.panes(), current.tab) === current.pane
  }

  open(spaces: readonly PageSpace[], name: string): void {
    const space = spaces.find((s) => s.active)
    const active = space?.tabs.find((t) => t.active)

    if (!space || !active) return

    const current = this.host.slot.get()

    if (current && active.id === current.tab && this.owns(current)) {
      if (active.name !== name) this.host.run("tab.rename", { id: current.tab, name })

      return
    }

    this.host.slot.set({ tab: active.id, space: space.id, before: space.tabs.map((t) => t.id), name })
    this.host.run("tab.new", { space: space.id, mod: START_MOD, name })
  }

  leave(): void {
    const current = this.host.slot.get()

    if (!current) return
    this.host.slot.set(null)

    if (this.owns(current)) this.host.run("tab.close", { id: current.tab })
  }

  sync(spaces: readonly PageSpace[], start: StartRequest | null, homeKey: string | null): PageTarget | null {
    const key = start?.key ?? homeKey

    if (key === null) return null

    const space = spaces.find((s) => s.active)
    const active = space?.tabs.find((t) => t.active)
    const current = this.host.slot.get()

    if (current && current.tab !== active?.id) {
      if ("pane" in current || !active || space?.id !== current.space) return null

      if (active.name !== current.name || current.before.includes(active.id)) return null

      const pane = singleStartPane(this.host.panes(), active.id)

      if (pane === null) return null
      this.host.slot.set({ tab: active.id, pane })
    }

    return { key, start, child: start ? "start" : PROJECT_HOME }
  }
}
