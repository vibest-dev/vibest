import type { ProjectGroup } from "@vibest/state/project-groups"
import { chosenMark, FAVICONS } from "@vibest/state/project-mark"
import type { AsyncContext, Color, Element } from "gpui-kit"
import { appHome, exec } from "herdr"

import { lettersOn } from "./mark-style.ts"
import { appTile, markDot } from "./mark-tile.ts"
import { viewState } from "./view-state.ts"

const ICONS = "cache/vibest-icons"

const COPY_FIRST =
  'to=$1; shift; for f in "$@"; do [ -f "$f" ] || continue; ext=${f##*.}; mkdir -p "${to%/*}"; cmp -s "$f" "$to.$ext" || cp "$f" "$to.$ext"; printf %s "$ext"; exit 0; done'

const favicon = async (directory: string): Promise<string | null> => {
  const name = `${ICONS}/${directory.replaceAll(/[^A-Za-z0-9]+/g, "_")}`
  const candidates = FAVICONS.map((file) => `${directory}/${file}`)
  const copied = await exec("sh", ["-c", COPY_FIRST, "favicon", `${appHome()}/${name}`, ...candidates])

  return copied.stdout ? `${name}.${copied.stdout}` : null
}

const localDirectory = (g: ProjectGroup): string | null =>
  g.members.find((m) => m.machine === null)?.project.project.directory ?? null

export class ProjectTiles {
  readonly favicons = new Map<string, string | null>()

  constructor(readonly cx: AsyncContext) {}

  favicon(g: ProjectGroup): string | null {
    const directory = localDirectory(g)

    return directory === null ? null : (this.favicons.get(directory) ?? null)
  }

  find(groups: readonly ProjectGroup[]): void {
    if (!lettersOn()) return

    for (const g of groups) {
      const directory = localDirectory(g)

      if (directory === null || this.favicons.has(directory)) continue

      this.favicons.set(directory, null)
      this.cx.spawn(async (task) => {
        const found = await favicon(directory).catch((): null => null)

        if (found === null) return

        this.favicons.set(directory, found)
        task.notify()
      })
    }
  }

  tile(g: ProjectGroup, badge: Color | null, ring: Color, status?: string, size?: number): Element {
    const choice = viewState.projectMarks.get()[g.key]
    const mark = chosenMark(g.label, choice)

    if (!lettersOn()) return markDot(mark.color, badge, ring, status)

    return appTile(mark, choice ? null : this.favicon(g), badge, ring, status, size)
  }
}
