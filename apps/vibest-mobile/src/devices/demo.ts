import { DEMO_LAPTOP, DEMO_MACHINE, DEMO_SERVER } from "@vibest/app-api/demo"
import { listeners } from "@vibest/app-api/listeners"

import type { ActivePairing, ServerPhone, TrustedPeer } from "./protocol.ts"
import { deviceNameOf, type DevicesActions, type DevicesSnapshot, NOT_SIGNED_IN } from "./store.ts"

const DAY_MS = 86_400_000

const daysAgo = (days: number): string => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10)

const OWN = { linkKey: "a0".repeat(32), sealKey: `${"A".repeat(43)}=` }

const IPAD = { linkKey: "d0".repeat(32), sealKey: `${"B".repeat(43)}=` }

const OWN_ID = "13".repeat(32)

const IPAD_ID = "10".repeat(32)

const phones = (): readonly ServerPhone[] => [
  { ...OWN, id: OWN_ID, canRing: true, seenOn: daysAgo(0) },
  { ...IPAD, id: IPAD_ID, canRing: false, seenOn: daysAgo(0) },
]

const ASKS: ActivePairing = {
  pairId: "77".repeat(16),
  role: "existing",
  peerPhoneId: IPAD_ID,
  peerSealKeyFromServer: IPAD.sealKey,
  ownNonce: "66".repeat(32),
  peerName: "iPad",
  code: "707 857",
  stage: "confirm",
}

const TRUSTED: TrustedPeer = {
  ...IPAD,
  phoneId: IPAD_ID,
  name: "iPad",
  computers: {
    [DEMO_MACHINE]: { deviceId: "00000000-0000-4000-8000-000000000101", name: "Mac mini" },
    [DEMO_SERVER]: { deviceId: "00000000-0000-4000-8000-000000000102", name: "Build server" },
  },
  pending: [{ id: DEMO_LAPTOP, name: "MacBook Pro" }],
  tooOld: [],
  theirPending: [],
  theirTooOld: [],
  waiting: false,
}

export class DemoDevicesStore implements DevicesActions {
  snapshot = NOT_SIGNED_IN
  readonly changes = listeners<[]>()

  readonly subscribe = (listener: () => void): (() => void) => this.changes.on(listener)

  readonly getSnapshot = (): DevicesSnapshot => this.snapshot

  change(next: Partial<DevicesSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    this.changes.tell()
  }

  async signIn(news: boolean): Promise<boolean> {
    this.change({ account: { ...OWN, phoneId: OWN_ID, news }, serverPhones: phones(), pairings: [ASKS] })

    return true
  }

  async askAgain(): Promise<void> {
    this.change({ asking: "done", pairings: [ASKS] })
  }

  async sync(): Promise<boolean> {
    return true
  }

  async trust(): Promise<void> {
    this.change({ pairings: [], trusted: { [IPAD_ID]: TRUSTED } })
  }

  reject(): void {
    this.change({ asking: "refused", pairings: [] })
  }

  shareComputer(): void {}

  async removeDevice(phoneId: string): Promise<void> {
    const from = Object.values(this.snapshot.trusted[phoneId]?.computers ?? {}).map(({ name }) => name)

    this.change({
      removal: { phoneId, deviceName: deviceNameOf(this.snapshot, phoneId), from, missed: [] },
      serverPhones: this.snapshot.serverPhones.filter(({ id }) => id !== phoneId),
      trusted: {},
      pairings: [],
    })
  }

  async signOut(): Promise<void> {
    this.change(NOT_SIGNED_IN)
  }

  deleteAccount(): Promise<void> {
    return this.signOut()
  }

  async turnOffNews(): Promise<void> {
    const { account } = this.snapshot

    if (account !== null) this.change({ account: { ...account, news: false } })
  }
}
