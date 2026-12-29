import { vibestUpdateOffer } from "../../shared/vibest-update.ts"

export interface VibestUpdateHost {
  readonly layoutVersion: string | undefined
  readonly isPutOff: () => boolean
  readonly isRunning: () => boolean
  readonly open: () => string
  readonly close: (id: string) => void
}

export class VibestUpdateController {
  private shown: string | null = null
  private openedFor: "refused" | "older" | null = null

  constructor(readonly host: VibestUpdateHost) {}

  get active(): boolean {
    return this.shown !== null || this.host.isRunning()
  }

  openNow(note: string, vibestdVersion: string): void {
    const offer = vibestUpdateOffer(note, vibestdVersion, this.host.layoutVersion, false)

    if (!offer.shown) return

    if (this.shown !== null) this.host.close(this.shown)

    this.shown = this.host.open()
    this.openedFor = offer.canWait ? "older" : "refused"
  }

  follow(note: string, vibestdVersion: string): void {
    const running = this.host.isRunning()
    const putOff = this.host.isPutOff()
    const offer = vibestUpdateOffer(note, vibestdVersion, this.host.layoutVersion, putOff)

    if (offer.shown) {
      const reason = offer.canWait ? "older" : "refused"

      if (this.openedFor !== reason) {
        if (this.shown === null) this.shown = this.host.open()

        this.openedFor = reason
      }

      return
    }

    if (running) return

    if (this.shown !== null) {
      this.host.close(this.shown)
      this.shown = null
    }

    if (!putOff) this.openedFor = null
  }
}
