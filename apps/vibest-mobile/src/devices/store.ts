import type { AddDeviceRequest, RemoveDeviceRequest } from "@vibest/app-api/api"
import { listeners } from "@vibest/app-api/listeners"
import { type Computer, PIPE_BASE } from "@vibest/app-api/pairing"
import type { Device } from "@vibest/schema/device"
import { Predicate } from "effect"
import * as SecureStore from "expo-secure-store"

import type { DevicesDriver } from "./driver.ts"
import { advancePairingLetter, buildInitialPairings, signedFetch } from "./pairing.ts"
import {
  type AccountRecord,
  type ActivePairing,
  type Asking,
  type ComputerRef,
  type ComputersLetter,
  type DevicesRecord,
  EMPTY_RECORD,
  LETTER_MODE_AUTH,
  LETTER_MODE_BASE,
  type OutgoingLetter,
  packComputersLetters,
  parseBaseLetter,
  parseComputersLetter,
  parseReadPhonesResponse,
  parseRecord,
  parseSignInResponse,
  type ServerPhone,
  type SharedComputer,
  type TrustedPeer,
} from "./protocol.ts"

const STORE_NAME = "vibest.your-devices"

const MAX_FINISHED_PAIR_IDS = 100

const MAX_UNOPENED_LETTERS = 50

const SERVICE_UNREACHABLE = "Couldn't reach the account service."

const APPLE_FAILED = "Couldn't sign in with Apple."

export interface DevicesBridge {
  readonly listComputers: () => readonly Computer[]
  readonly isConnected: (environmentId: string) => boolean
  readonly addDevice: (request: AddDeviceRequest) => Promise<Device.Added>
  readonly removeDevice: (request: RemoveDeviceRequest) => Promise<void>
  readonly saveComputers: (computers: readonly Computer[]) => Promise<void>
  readonly getPushToken: () => string | null
}

export interface DevicesPersistence {
  readonly read: () => string | null
  readonly write: (text: string) => void
}

export const defaultPersistence: DevicesPersistence = {
  read: () => SecureStore.getItem(STORE_NAME),
  write: (text) =>
    SecureStore.setItem(STORE_NAME, text, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
}

export interface Removal {
  readonly phoneId: string
  readonly deviceName: string
  readonly from: readonly string[]
  readonly missed: readonly string[]
}

export interface DevicesSnapshot {
  readonly account: AccountRecord | null
  readonly asking: Asking
  readonly serverPhones: readonly ServerPhone[]
  readonly trusted: Readonly<Record<string, TrustedPeer>>
  readonly pairings: readonly ActivePairing[]
  readonly removal: Removal | null
  readonly serviceError: string | null
  readonly busy: boolean
}

export const NOT_SIGNED_IN: DevicesSnapshot = {
  account: null,
  asking: "done",
  serverPhones: [],
  trusted: {},
  pairings: [],
  removal: null,
  serviceError: null,
  busy: false,
}

export type DevicesActions = Pick<
  DevicesStore,
  | "subscribe"
  | "getSnapshot"
  | "signIn"
  | "askAgain"
  | "sync"
  | "trust"
  | "reject"
  | "shareComputer"
  | "removeDevice"
  | "signOut"
  | "deleteAccount"
  | "turnOffNews"
>

const refOf = ({ id, name }: Computer): ComputerRef => ({ id, name })

const namesOf = (refs: readonly ComputerRef[]): readonly string[] => refs.map(({ name }) => name)

const without = (refs: readonly ComputerRef[], computers: readonly { readonly id: string }[]): readonly ComputerRef[] =>
  refs.filter(({ id }) => !computers.some((each) => each.id === id))

export const deviceNameOf = (
  { trusted, pairings }: Pick<DevicesSnapshot, "trusted" | "pairings">,
  phoneId: string,
): string =>
  trusted[phoneId]?.name ?? pairings.find(({ peerPhoneId }) => peerPhoneId === phoneId)?.peerName ?? "Another device"

export const isWaitingForComputers = ({ trusted }: Pick<DevicesSnapshot, "trusted">): boolean =>
  Object.values(trusted).some(({ waiting }) => waiting)

export const phonesToAsk = ({
  account,
  serverPhones,
  trusted,
  pairings,
}: Pick<DevicesSnapshot, "account" | "serverPhones" | "trusted" | "pairings">): readonly ServerPhone[] =>
  serverPhones.filter(
    ({ id }) =>
      id !== account?.phoneId &&
      trusted[id]?.waiting !== false &&
      !pairings.some(({ peerPhoneId }) => peerPhoneId === id),
  )

const isUnreachable = (status: number): boolean => status === 0 || status >= 500

export class DevicesStore {
  record: DevicesRecord
  serverPhones: readonly ServerPhone[] = []
  removal: Removal | null = null
  serviceError: string | null = null
  busy = false
  snapshot: DevicesSnapshot
  readonly changes = listeners<[]>()
  syncInFlight: Promise<boolean> | null = null
  sending: Promise<void> | null = null

  constructor(
    readonly driver: DevicesDriver,
    readonly bridge: DevicesBridge,
    readonly persistence: DevicesPersistence = defaultPersistence,
  ) {
    this.record = parseRecord(persistence.read())
    this.snapshot = this.buildSnapshot()
  }

  readonly subscribe = (listener: () => void): (() => void) => this.changes.on(listener)

  readonly getSnapshot = (): DevicesSnapshot => this.snapshot

  buildSnapshot(): DevicesSnapshot {
    const { account, asking, trusted, pairings } = this.record
    const { serverPhones, removal, serviceError, busy } = this

    return { account, asking, serverPhones, trusted, pairings, removal, serviceError, busy }
  }

  emit(): void {
    this.snapshot = this.buildSnapshot()
    this.changes.tell()
  }

  mutate(next: Partial<DevicesRecord>): void {
    this.record = { ...this.record, ...next }
    this.persistence.write(JSON.stringify(this.record))
    this.emit()
  }

  changePeer(phoneId: string, change: (latest: TrustedPeer) => TrustedPeer): TrustedPeer | null {
    const latest = this.record.trusted[phoneId]

    if (latest === undefined) return null

    const next = change(latest)

    this.mutate({ trusted: { ...this.record.trusted, [phoneId]: next } })

    return next
  }

  clearAccount(): void {
    this.serverPhones = []
    this.removal = null
    this.serviceError = null
    this.mutate(EMPTY_RECORD)
  }

  fail(message: string): false {
    this.serviceError = message
    this.emit()

    return false
  }

  refused(status: number): false {
    if (status !== 401) return this.fail(SERVICE_UNREACHABLE)

    this.clearAccount()

    return false
  }

  async whileBusy<T>(work: () => Promise<T>): Promise<T> {
    this.busy = true
    this.serviceError = null
    this.emit()

    try {
      return await work()
    } finally {
      this.busy = false
      this.emit()
    }
  }

  sendUnsent(): Promise<void> {
    this.sending ??= this.runSendUnsent().finally(() => {
      this.sending = null
    })

    return this.sending
  }

  async runSendUnsent(): Promise<void> {
    for (let letter = this.record.unsent[0]; letter !== undefined; letter = this.record.unsent[0]) {
      const { recipientId, sealed, ring } = letter
      const body = JSON.stringify({ sealed, ring })
      const result = await signedFetch(this.driver, "POST", `/phones/${recipientId}/letters`, body)

      if (!result.ok && (result.status === 401 || isUnreachable(result.status))) {
        this.refused(result.status)

        return
      }

      const sent = letter

      this.mutate({ unsent: this.record.unsent.filter((each) => each !== sent) })
    }
  }

  async signIn(news: boolean): Promise<boolean> {
    if (this.busy) return false

    return this.whileBusy(async () => {
      const { linkKey, sealKey, phoneId } = await this.driver.native.deviceIdentity(await this.driver.readLinkKey())
      const apple = await this.driver.native.signInWithApple(phoneId, news)

      if (apple === null) return false

      const pushToken = this.bridge.getPushToken()

      const result = await signedFetch(
        this.driver,
        "POST",
        "/signin",
        JSON.stringify({
          identityToken: apple.identityToken,
          linkKey,
          sealKey,
          ...(pushToken !== null && { pushToken }),
          news,
        }),
      )

      if (!result.ok) return this.fail(isUnreachable(result.status) ? SERVICE_UNREACHABLE : APPLE_FAILED)

      const answer = parseSignInResponse(result.text)

      if (answer === null) return this.fail(SERVICE_UNREACHABLE)

      this.mutate({ account: { phoneId, linkKey, sealKey, news: answer.news }, asking: "due" })
      await this.sync()

      return true
    }).catch(() => this.fail(APPLE_FAILED))
  }

  async askAgain(): Promise<void> {
    if (this.record.account === null || this.busy) return

    this.mutate({ asking: "due" })
    await this.whileBusy(() => this.sync())
  }

  async askOtherPhones(account: AccountRecord): Promise<void> {
    const step = await buildInitialPairings(this.driver, account, phonesToAsk(this.snapshot))

    this.mutate({
      asking: "done",
      pairings: [...this.record.pairings, ...step.pairings],
      unsent: [...this.record.unsent, ...step.outgoing],
    })
  }

  async renew(changes: { readonly pushToken?: string | null; readonly news?: false } = {}): Promise<boolean> {
    if (this.record.account === null) return false

    const result = await signedFetch(this.driver, "PATCH", "/phone", JSON.stringify(changes))

    return result.ok || this.refused(result.status)
  }

  async turnOffNews(): Promise<void> {
    if (!(await this.renew({ news: false }))) return

    const { account } = this.record

    if (account !== null) this.mutate({ account: { ...account, news: false } })
  }

  sync(): Promise<boolean> {
    this.syncInFlight ??= this.runSync().finally(() => {
      this.syncInFlight = null
    })

    return this.syncInFlight
  }

  async runSync(): Promise<boolean> {
    if (this.record.account === null) return false

    const result = await signedFetch(this.driver, "GET", "/phones")

    if (!result.ok) return this.refused(result.status)

    const answer = parseReadPhonesResponse(result.text)

    if (answer === null) return this.fail(SERVICE_UNREACHABLE)

    this.serviceError = null
    this.serverPhones = answer.phones
    this.emit()

    for (const { sealed } of answer.letters) await this.receive(sealed)

    const { account, asking } = this.record

    if (account !== null && asking === "due") await this.askOtherPhones(account)

    await this.admitConnected()
    await this.sendUnsent()

    return true
  }

  async receive(sealed: string): Promise<void> {
    const mode = await this.driver.native.letterMode(sealed).catch(() => null)

    if (mode === LETTER_MODE_BASE) await this.receivePairing(sealed)

    if (mode === LETTER_MODE_AUTH && !(await this.receiveComputers(sealed)) && this.record.pairings.length > 0)
      this.mutate({ unopenedAuthLetters: [...this.record.unopenedAuthLetters, sealed].slice(-MAX_UNOPENED_LETTERS) })
  }

  async receivePairing(sealed: string): Promise<void> {
    const { account } = this.record
    const json = await this.driver.native.openBaseLetter(sealed).catch(() => null)
    const letter = json === null ? null : parseBaseLetter(json)

    if (account === null || letter === null || this.record.finishedPairIds.includes(letter.pairId)) return

    const step = await advancePairingLetter(this.driver, account, this.serverPhones, this.record.pairings, letter)

    if (step === null) return

    if (step.abortedPairId === undefined)
      this.mutate({
        pairings: step.pairings,
        unsent: [...this.unsentWithout(step.pairings), ...step.outgoing],
      })
    else this.reject(step.abortedPairId)
  }

  unsentWithout(kept: readonly ActivePairing[]): readonly OutgoingLetter[] {
    const gone = this.record.pairings.filter(({ pairId }) => !kept.some((each) => each.pairId === pairId))

    return this.record.unsent.filter((letter) => !gone.some(({ pairId }) => pairId === letter.pairId))
  }

  finish(pairId: string): Pick<DevicesRecord, "pairings" | "finishedPairIds"> {
    return {
      pairings: this.record.pairings.filter((each) => each.pairId !== pairId),
      finishedPairIds: [...this.record.finishedPairIds, pairId].slice(-MAX_FINISHED_PAIR_IDS),
    }
  }

  reject(pairId: string): void {
    const finished = this.finish(pairId)

    this.mutate({
      ...finished,
      asking: "refused",
      unsent: this.unsentWithout(finished.pairings),
      ...(finished.pairings.length === 0 && { unopenedAuthLetters: [] }),
    })
  }

  async receiveComputers(sealed: string): Promise<boolean> {
    const peers = Object.values(this.record.trusted)

    const opened = await this.driver.native
      .openAuthLetter(
        sealed,
        peers.map(({ sealKey }) => sealKey),
      )
      .catch(() => null)

    const peer = peers.find(({ sealKey }) => sealKey === opened?.senderSealKey)
    const letter = opened === null ? null : parseComputersLetter(opened.json)

    if (peer === undefined || letter === null) return false

    await this.takeComputers(peer.phoneId, letter)

    return true
  }

  async openKeptLetters(): Promise<void> {
    const kept: string[] = []

    for (const sealed of this.record.unopenedAuthLetters) if (!(await this.receiveComputers(sealed))) kept.push(sealed)

    this.mutate({ unopenedAuthLetters: this.record.pairings.length === 0 ? [] : kept })
  }

  async takeComputers(phoneId: string, { name, computers, pending, tooOld }: ComputersLetter): Promise<void> {
    if (computers.length > 0)
      await this.bridge.saveComputers(
        computers.map((each) => ({
          id: each.environmentId,
          name: each.name,
          url: PIPE_BASE,
          token: "",
          deviceId: each.deviceId,
          peer: { publicKey: each.publicKey, relays: each.relays },
        })),
      )

    this.changePeer(phoneId, (latest) => ({
      ...latest,
      waiting: false,
      name: name.slice(0, 80),
      computers: {
        ...latest.computers,
        ...Object.fromEntries(
          computers.map((each) => [each.environmentId, { deviceId: each.senderDeviceId, name: each.name }]),
        ),
      },
      theirPending: pending ?? latest.theirPending,
      theirTooOld: tooOld ?? latest.theirTooOld,
    }))
  }

  async trust(pairId: string): Promise<void> {
    const pairing = this.record.pairings.find((each) => each.pairId === pairId)

    if (
      pairing?.stage !== "confirm" ||
      pairing.peerLinkKey === undefined ||
      pairing.peerSealKey === undefined ||
      pairing.peerName === undefined
    )
      return

    const own = this.bridge.listComputers().filter((computer) => computer.peer !== undefined)

    const peer: TrustedPeer = {
      phoneId: pairing.peerPhoneId,
      linkKey: pairing.peerLinkKey,
      sealKey: pairing.peerSealKey,
      name: pairing.peerName,
      computers: this.record.trusted[pairing.peerPhoneId]?.computers ?? {},
      pending: [],
      tooOld: [],
      theirPending: [],
      theirTooOld: [],
      waiting: own.length === 0,
    }

    this.mutate({ ...this.finish(pairId), trusted: { ...this.record.trusted, [peer.phoneId]: peer } })

    await this.whileBusy(async () => {
      await this.admit(peer.phoneId, own, true)
      await this.sendUnsent()
      await this.openKeptLetters()

      if (isWaitingForComputers(this.record)) await this.sync()
    })
  }

  async admit(phoneId: string, targets: readonly Computer[], isFirst = false): Promise<void> {
    const peer = this.record.trusted[phoneId]

    if (peer === undefined) return

    const admitted: SharedComputer[] = []
    const off: Computer[] = []
    const tooOld: Computer[] = []

    for (const computer of targets) {
      if (computer.peer === undefined) continue

      if (!this.bridge.isConnected(computer.id)) {
        off.push(computer)
        continue
      }

      try {
        const { deviceId } = await this.bridge.addDevice({
          environmentId: computer.id,
          computerName: computer.name,
          publicKey: peer.linkKey,
          name: peer.name,
        })

        admitted.push({
          environmentId: computer.id,
          deviceId,
          senderDeviceId: computer.deviceId,
          name: computer.name,
          publicKey: computer.peer.publicKey,
          relays: computer.peer.relays,
        })
      } catch (error) {
        const unsupported = error instanceof Error && Predicate.isTagged(error, "DeviceAddUnsupported")

        ;(unsupported ? tooOld : off).push(computer)
      }
    }

    const changed = this.changePeer(phoneId, (latest) => ({
      ...latest,
      computers: {
        ...latest.computers,
        ...Object.fromEntries(admitted.map(({ environmentId, deviceId, name }) => [environmentId, { deviceId, name }])),
      },
      pending: [...without(latest.pending, targets), ...off.map(refOf)],
      tooOld: [...without(latest.tooOld, targets), ...tooOld.map(refOf)],
    }))

    const isNews = isFirst || admitted.length > 0 || without(tooOld, peer.tooOld).length > 0

    if (changed === null || !isNews) return

    const letters: OutgoingLetter[] = []

    for (const json of packComputersLetters(
      this.driver.deviceName(),
      admitted,
      namesOf(changed.pending),
      namesOf(changed.tooOld),
    ))
      letters.push({ recipientId: phoneId, sealed: await this.driver.native.sealAuthLetter(json, changed.sealKey) })

    this.mutate({ unsent: [...this.record.unsent, ...letters] })
  }

  shareComputer(computer: Computer): void {
    if (computer.peer === undefined) return

    for (const phoneId of Object.keys(this.record.trusted))
      this.changePeer(phoneId, (latest) => ({
        ...latest,
        pending: [...without(latest.pending, [computer]), refOf(computer)],
      }))
  }

  async onComputerConnected(environmentId: string): Promise<void> {
    const isAwaited = Object.values(this.record.trusted).some(({ pending, tooOld }) =>
      [...pending, ...tooOld].some(({ id }) => id === environmentId),
    )

    if (!isAwaited || !(await this.sync())) return

    await this.admitConnected(environmentId)
    await this.sendUnsent()
  }

  async admitConnected(justConnected?: string): Promise<void> {
    for (const { id: phoneId } of this.serverPhones) {
      const peer = this.record.trusted[phoneId]

      if (peer === undefined) continue

      const awaited = [...peer.pending, ...peer.tooOld.filter(({ id }) => id === justConnected)]

      const targets = this.bridge
        .listComputers()
        .filter((computer) => this.bridge.isConnected(computer.id) && awaited.some(({ id }) => id === computer.id))

      if (targets.length > 0) await this.admit(phoneId, targets)
    }
  }

  async removeDevice(phoneId: string): Promise<void> {
    if (this.record.account === null || this.busy) return

    const from = new Set(this.removal?.phoneId === phoneId ? this.removal.from : [])

    await this.whileBusy(async () => {
      const deviceName = deviceNameOf(this.record, phoneId)
      const left = Object.entries(this.record.trusted[phoneId]?.computers ?? {})
      const missed: typeof left = []

      for (const entry of left) {
        const [environmentId, { deviceId, name }] = entry

        const removed =
          this.bridge.isConnected(environmentId) &&
          (await this.bridge.removeDevice({ environmentId, deviceId }).then(
            () => true,
            () => false,
          ))

        if (removed) from.add(name)
        else missed.push(entry)
      }

      const result = await signedFetch(this.driver, "DELETE", `/phones/${phoneId}`)
      const isSignedOut = result.ok || result.status === 404

      this.removal =
        isSignedOut || from.size + missed.length > 0
          ? { phoneId, deviceName, from: [...from], missed: missed.map(([, { name }]) => name) }
          : null

      if (!isSignedOut) {
        this.changePeer(phoneId, (latest) => ({ ...latest, computers: Object.fromEntries(missed) }))
        this.refused(result.status)

        return
      }

      const trusted = Object.fromEntries(Object.entries(this.record.trusted).filter(([id]) => id !== phoneId))

      this.serverPhones = this.serverPhones.filter((phone) => phone.id !== phoneId)
      this.mutate({ trusted, pairings: this.record.pairings.filter((each) => each.peerPhoneId !== phoneId) })
    })
  }

  async signOut(): Promise<void> {
    const { account } = this.record

    if (account === null || this.busy) return

    await this.whileBusy(async () => {
      const result = await signedFetch(this.driver, "DELETE", `/phones/${account.phoneId}`)

      if (result.ok || result.status === 404) this.clearAccount()
      else this.refused(result.status)
    })
  }

  async deleteAccount(): Promise<void> {
    if (this.record.account === null || this.busy) return

    await this.whileBusy(async () => {
      const apple = await this.driver.native.signInWithApple(null, false)

      if (apple === null) return

      const result = await signedFetch(
        this.driver,
        "DELETE",
        "/account",
        JSON.stringify({ authorizationCode: apple.authorizationCode }),
      )

      if (result.ok) this.clearAccount()
      else this.refused(result.status)
    }).catch(() => this.fail(APPLE_FAILED))
  }
}
