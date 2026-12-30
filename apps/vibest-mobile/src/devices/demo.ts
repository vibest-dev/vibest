import { DEMO_LAPTOP, DEMO_MACHINE, DEMO_SERVER } from "@vibest/app-api/demo"
import { listeners } from "@vibest/app-api/listeners"

import type { AccountRecord, ActivePairing, ServerPhone, TrustedPeer } from "./protocol.ts"
import type { DevicesSnapshot, RemoveMissed } from "./store.ts"

const OWN_ID = "1325b850c2871916eae203f0efc3c8987f64e5e3cdb27679e6d1fa97808357e6"
const IPAD_ID = "10ba682c8ad13513971e8b56881aab8bd702bb807796eca81932c735a94d6e6d"
const OWN_LINK = "a09aa5f47a6759802ff955f8dc2d2a14a5c99d23be97f864127ff9383455a4f0"
const IPAD_LINK = "d04ab232742bb4ab3a1368bd4615e4e6d0224ab71a016baf8520a332c9778737"
const OWN_SEAL = "hudrjdCI2r9G2U1IIKJRhhN23mnDo28uU/i//NtRngA="
const IPAD_SEAL = "oEWIt0aDM09udnDbRcyhKI/CwUmdeHFdlFb12ZJhqCM="

const todayIso = (offsetDays = 0): string => new Date(Date.now() - offsetDays * 86_400_000).toISOString().slice(0, 10)

const demoAccount = (news = false): AccountRecord => ({
  personId: "p_demo_account",
  phoneId: OWN_ID,
  linkKey: OWN_LINK,
  sealKey: OWN_SEAL,
  news,
  seenOn: todayIso(0),
})

const demoPhones = (): readonly ServerPhone[] => [
  { id: OWN_ID, linkKey: OWN_LINK, sealKey: OWN_SEAL, canRing: true, seenOn: todayIso(0) },
  { id: IPAD_ID, linkKey: IPAD_LINK, sealKey: IPAD_SEAL, canRing: false, seenOn: todayIso(2) },
]

const demoTrusted = () => ({
  [IPAD_ID]: {
    phoneId: IPAD_ID,
    linkKey: IPAD_LINK,
    sealKey: IPAD_SEAL,
    name: "iPad",
    trustedAt: Date.now() - 2 * 86_400_000,
    computers: {
      [DEMO_MACHINE]: "00000000-0000-4000-8000-000000000101",
      [DEMO_SERVER]: "00000000-0000-4000-8000-000000000102",
    },
    pendingComputers: [{ id: DEMO_LAPTOP, name: "MacBook Pro" }],
    needsUpgradeComputers: [],
  } satisfies TrustedPeer,
})

const demoPairingExisting = (): ActivePairing => ({
  pairId: "77777777777777777777777777777777",
  role: "existing",
  peerPhoneId: IPAD_ID,
  peerSealKeyFromServer: IPAD_SEAL,
  ownNonce: "66".repeat(32),
  ownCommit: "6c".repeat(32),
  peerCommit: "5a".repeat(32),
  peerLinkKey: IPAD_LINK,
  peerSealKey: IPAD_SEAL,
  peerName: "iPad",
  code: "707 857",
  stage: "confirm",
})

const demoPairingNew = (stage: "committed" | "confirm"): ActivePairing => ({
  pairId: "77777777777777777777777777777777",
  role: "new",
  peerPhoneId: OWN_ID,
  peerSealKeyFromServer: OWN_SEAL,
  ownNonce: "55".repeat(32),
  ownCommit: "5a".repeat(32),
  ...(stage === "confirm" && {
    peerCommit: "6c".repeat(32),
    peerLinkKey: OWN_LINK,
    peerSealKey: OWN_SEAL,
    peerName: "iPhone",
    code: "707 857",
  }),
  stage,
})

const BASE_EMPTY: DevicesSnapshot = {
  account: null,
  serverPhones: [],
  trusted: {},
  pairings: [],
  incomingPending: {},
  incomingTooOld: {},
  removeMissed: null,
  serviceError: null,
  busy: false,
  syncing: false,
  waitingForComputers: false,
}

export type DemoPreviewState =
  | "signed-out"
  | "waiting"
  | "digits-existing"
  | "digits-new"
  | "list"
  | "remove"
  | "unreachable"

export const demoPreviewSnapshot = (preview: string | undefined): DevicesSnapshot | null => {
  switch (preview) {
    case "signed-out":
      return BASE_EMPTY
    case "waiting":
      return {
        ...BASE_EMPTY,
        account: { ...demoAccount(false), phoneId: IPAD_ID, linkKey: IPAD_LINK, sealKey: IPAD_SEAL },
        serverPhones: demoPhones(),
        pairings: [demoPairingNew("committed")],
      }
    case "digits-existing":
      return {
        ...BASE_EMPTY,
        account: demoAccount(false),
        serverPhones: demoPhones(),
        pairings: [demoPairingExisting()],
      }
    case "digits-new":
      return {
        ...BASE_EMPTY,
        account: { ...demoAccount(false), phoneId: IPAD_ID, linkKey: IPAD_LINK, sealKey: IPAD_SEAL },
        serverPhones: demoPhones(),
        pairings: [demoPairingNew("confirm")],
      }
    case "list":
    case "remove":
      return {
        ...BASE_EMPTY,
        account: demoAccount(false),
        serverPhones: demoPhones(),
        trusted: demoTrusted(),
      }
    case "unreachable":
      return {
        ...BASE_EMPTY,
        account: demoAccount(false),
        serverPhones: [demoPhones()[0]!],
        trusted: demoTrusted(),
        serviceError: "Couldn't reach the account service.",
      }
    default:
      return null
  }
}

export class DemoDevicesStore {
  snapshot: DevicesSnapshot = BASE_EMPTY
  readonly changes = listeners<[]>()

  readonly subscribe = (listener: () => void): (() => void) => this.changes.on(listener)

  readonly getSnapshot = (): DevicesSnapshot => this.snapshot

  set(next: DevicesSnapshot): void {
    this.snapshot = next
    this.changes.tell()
  }

  async signIn(news: boolean): Promise<boolean> {
    this.set({
      ...BASE_EMPTY,
      account: demoAccount(news),
      serverPhones: demoPhones(),
      trusted: demoTrusted(),
    })

    return true
  }

  async sync(): Promise<boolean> {
    if (this.snapshot.serviceError !== null) {
      this.set({ ...this.snapshot, serviceError: null })
    }

    return true
  }

  async allow(pairId: string): Promise<void> {
    this.set({
      ...this.snapshot,
      trusted: demoTrusted(),
      pairings: this.snapshot.pairings.filter((each) => each.pairId !== pairId),
    })
  }

  reject(pairId: string): void {
    this.set({
      ...this.snapshot,
      pairings: this.snapshot.pairings.filter((each) => each.pairId !== pairId),
    })
  }

  async confirmSameNumber(pairId: string): Promise<void> {
    this.set({
      ...this.snapshot,
      pairings: this.snapshot.pairings.filter((each) => each.pairId !== pairId),
    })
  }

  async removeDevice(phoneId: string): Promise<RemoveMissed | null> {
    const peer = this.snapshot.trusted[phoneId]
    const missed: RemoveMissed = { deviceName: peer?.name ?? "iPad", computers: ["MacBook Pro"] }

    this.set({
      ...this.snapshot,
      serverPhones: this.snapshot.serverPhones.filter((each) => each.id !== phoneId),
      trusted: Object.fromEntries(Object.entries(this.snapshot.trusted).filter(([key]) => key !== phoneId)),
      removeMissed: missed,
    })

    return missed
  }

  async signOut(): Promise<boolean> {
    this.set(BASE_EMPTY)

    return true
  }

  async deleteAccount(): Promise<boolean> {
    this.set(BASE_EMPTY)

    return true
  }

  async turnOffNews(): Promise<boolean> {
    if (this.snapshot.account === null) return false

    this.set({ ...this.snapshot, account: { ...this.snapshot.account, news: false } })

    return true
  }

  clearRemoveMissed(): void {
    if (this.snapshot.removeMissed === null) return

    this.set({ ...this.snapshot, removeMissed: null })
  }
}
