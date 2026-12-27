import { NOT_CONNECTED } from "@vibest/state/vibest-model"
import type { AsyncContext, Context } from "gpui-kit"
import { exec } from "herdr"

const LOOK_AGAIN_MS = 3000
const START_TIMEOUT_MS = 60_000
const WITH_INSTALL_FOLDER = 'PATH="$PATH:$HOME/.local/bin"; '

export class VibestProgram {
  installed: boolean | null = null
  starting = false
  failed = false
  private looking = false

  constructor(readonly cx: AsyncContext) {}

  follow(note: string): void {
    if (note === "") {
      this.installed = null
      this.starting = false
      this.failed = false
    }

    if (note !== NOT_CONNECTED || this.installed === true || this.looking) return

    this.looking = true
    this.cx.spawn(async (task) => {
      const found = await exec("sh", ["-c", `${WITH_INSTALL_FOLDER}command -v vibest`]).catch((): null => null)

      this.installed = found?.code === 0

      if (this.installed) this.looking = false
      else
        task.timer.after(LOOK_AGAIN_MS, (later) => {
          this.looking = false
          later.notify()
        })

      task.notify()
    })
  }

  start(cx: Context): void {
    this.starting = true
    this.failed = false
    cx.notify()
    this.cx.spawn(async (task) => {
      const started = await exec("sh", ["-c", `${WITH_INSTALL_FOLDER}exec vibest server start`], {
        timeout: START_TIMEOUT_MS,
      }).catch((): null => null)

      if (started?.code !== 0) {
        this.starting = false
        this.failed = true
      }

      task.notify()
    })
  }
}
