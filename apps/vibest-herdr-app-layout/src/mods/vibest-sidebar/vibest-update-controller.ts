import {
  isCurrentVibest,
  vibestUpdateOffer,
  type VibestUpdateStatus,
  type VibestUpdateStore,
} from "../../shared/vibest-update.ts"

export interface VibestUpdateHost {
  readonly token: string
  readonly layoutVersion: string | undefined
  readonly store: VibestUpdateStore
  readonly open: () => string
  readonly close: (id: string) => void
}

export class VibestUpdateController {
  private shown: string | null = null
  private openedFor: "refused" | "older" | null = null

  constructor(readonly host: VibestUpdateHost) {
    this.host.store.write({ token: this.host.token, open: false, phase: "idle", putOff: false })
  }

  private status(): VibestUpdateStatus {
    const saved = this.host.store.read()

    if (saved?.token === this.host.token) return saved

    return { token: this.host.token, open: false, phase: "idle", putOff: false }
  }

  private closeShown(putOff: boolean): void {
    this.host.store.write({ token: this.host.token, open: false, phase: "idle", putOff })

    if (this.shown !== null) {
      this.host.close(this.shown)
      this.shown = null
    }
  }

  get active(): boolean {
    return this.status().open
  }

  openNow(note: string, vibestdVersion: string): void {
    const offer = vibestUpdateOffer(note, vibestdVersion, this.host.layoutVersion, false)

    if (!offer.shown) return

    const current = this.status()

    if (this.shown !== null) this.host.close(this.shown)

    this.host.store.write({ token: this.host.token, open: true, phase: "idle", putOff: current.putOff })
    this.shown = this.host.open()
    this.openedFor = offer.canWait ? "older" : "refused"
  }

  follow(note: string, vibestdVersion: string): void {
    const status = this.status()
    const current = isCurrentVibest(note, vibestdVersion, this.host.layoutVersion)

    if (status.open && status.phase !== "idle") {
      if (status.phase !== "running" && current) {
        this.closeShown(status.putOff)
        this.openedFor = null
      }

      return
    }

    if (!status.open && this.shown !== null) this.shown = null

    const offer = vibestUpdateOffer(note, vibestdVersion, this.host.layoutVersion, status.putOff)

    if (offer.shown) {
      const reason = offer.canWait ? "older" : "refused"

      if (this.openedFor !== reason) {
        if (!status.open) {
          this.host.store.write({ token: this.host.token, open: true, phase: "idle", putOff: status.putOff })
          this.shown = this.host.open()
        }

        this.openedFor = reason
      }

      return
    }

    if (this.shown !== null || status.open) this.closeShown(status.putOff)

    if (!status.putOff) this.openedFor = null
  }
}
