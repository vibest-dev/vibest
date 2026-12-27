import type { FirstStart } from "../../shared/first-start.ts"

export interface PopupHost {
  readonly open: () => string
  readonly close: (id: string) => void
  readonly askTalked: (answered: (talked: boolean | null) => void) => void
}

export class FirstPopup {
  talked: boolean | null = null
  private asked = false
  private welcomed = false
  private shown: string | null = null

  constructor(readonly host: PopupHost) {}

  get over(): boolean {
    return this.talked === true && this.shown === null
  }

  follow({ vibest, popup, page }: FirstStart): void {
    if (vibest === "ready" && !this.asked) {
      this.asked = true
      this.host.askTalked((talked) => (this.talked = talked))
    }

    if (popup && !this.welcomed && page !== "last-project") {
      this.welcomed = true
      this.shown = this.host.open()
    }

    if (this.shown === null || (this.talked !== true && vibest !== "mismatched")) return

    this.host.close(this.shown)
    this.shown = null
  }
}
