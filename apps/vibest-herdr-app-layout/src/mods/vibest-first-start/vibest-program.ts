import { NOT_CONNECTED } from "@vibest/state/vibest-model"
import type { exec } from "herdr"

import { vibestShellArgv } from "../../shared/vibest-shell.ts"

const LOOK_AGAIN_MS = 3000
const START_TIMEOUT_MS = 60_000
const ANSWER_MS = 15_000

export type After = (ms: number, then: () => void) => void

export interface ProgramView {
  readonly notify: () => void
  readonly spawn: (task: (after: After) => Promise<void>) => void
}

export class VibestProgram {
  installed: boolean | null = null
  starting = false
  failed = false
  private looking = false
  private readonly views = new Set<ProgramView>()

  constructor(
    readonly run: typeof exec,
    readonly homeDir: () => Promise<string> = async () => "",
  ) {}

  join(view: ProgramView): void {
    this.views.add(view)
  }

  leave(view: ProgramView): void {
    this.views.delete(view)
  }

  follow(note: string, view: ProgramView): void {
    if (note === "") {
      this.installed = null
      this.starting = false
      this.failed = false
    }

    if (note !== NOT_CONNECTED || this.installed === true || this.looking) return

    this.looking = true
    view.spawn(async (after) => {
      const [command, args] = vibestShellArgv("command -v vibest", await this.homeDir().catch(() => ""))
      const found = await this.run(command, args).catch((): null => null)

      this.installed = found?.code === 0

      if (this.installed) this.looking = false
      else
        after(LOOK_AGAIN_MS, () => {
          this.looking = false
          this.changed()
        })

      this.changed()
    })
  }

  start(view: ProgramView): void {
    if (this.starting) return

    this.starting = true
    this.failed = false
    this.changed()
    view.spawn(async (after) => {
      const [command, args] = vibestShellArgv("exec vibest server start", await this.homeDir().catch(() => ""))
      const started = await this.run(command, args, { timeout: START_TIMEOUT_MS }).catch((): null => null)

      if (started?.code === 0) after(ANSWER_MS, () => this.giveUp())
      else this.giveUp()
    })
  }

  private giveUp(): void {
    if (!this.starting) return

    this.starting = false
    this.failed = true
    this.changed()
  }

  private changed(): void {
    for (const view of this.views) view.notify()
  }
}
