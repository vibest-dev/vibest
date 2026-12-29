import { closeOverlay, openOverlay } from "herdr"

import { LAYOUT_VERSION } from "../../shared/layout-version.ts"
import { DIALOG_WIDTH } from "../../shared/tokens.ts"
import { viewState } from "../../shared/view-state.ts"
import { VibestUpdateController } from "./vibest-update-controller.ts"

export const UPDATE_DIALOG_WIDTH = DIALOG_WIDTH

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
    this.controller = new VibestUpdateController({
      token: this.launchToken,
      layoutVersion: LAYOUT_VERSION,
      store: {
        read: () => viewState.vibestUpdate.get(),
        write: (status) => viewState.vibestUpdate.set(status),
      },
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
