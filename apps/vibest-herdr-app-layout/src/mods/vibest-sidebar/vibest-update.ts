import { closeOverlay, openOverlay, setShared, shared } from "herdr"

import { LAYOUT_VERSION } from "../../shared/layout-version.ts"
import { SIGNAL } from "../../shared/view-state-slots.ts"
import { VibestUpdateController } from "./vibest-update-controller.ts"

export const UPDATE_DIALOG_WIDTH = 420

export const openVibestUpdateDialog = (token?: string): string =>
  openOverlay({
    mod: "vibest-update",
    kind: "dialog",
    modal: true,
    width: UPDATE_DIALOG_WIDTH,
    props: token === undefined ? {} : { token },
  })

export class VibestUpdateFollower {
  private readonly launchToken = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  private readonly controller: VibestUpdateController

  constructor() {
    setShared(SIGNAL.vibestUpdateOpen, null)
    this.controller = new VibestUpdateController({
      layoutVersion: LAYOUT_VERSION,
      isPutOff: () => shared(SIGNAL.vibestUpdatePutOff) === this.launchToken,
      isRunning: () => shared(SIGNAL.vibestUpdateRunning) === this.launchToken,
      open: () => openVibestUpdateDialog(this.launchToken),
      close: closeOverlay,
    })
  }

  get active(): boolean {
    return this.controller.active
  }

  openNow(note: string, vibestdVersion: string): void {
    this.controller.openNow(note, vibestdVersion)
  }

  follow(note: string, vibestdVersion: string): void {
    this.controller.follow(note, vibestdVersion)
  }
}
