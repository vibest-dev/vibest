import type { AddDeviceRequest, RemoveDeviceRequest } from "@vibest/app-api/api"
import { listeners } from "@vibest/app-api/listeners"
import { type Computer, PIPE_BASE } from "@vibest/app-api/pairing"
import type { Device } from "@vibest/schema/device"
import { Predicate } from "effect"

import { readStored, writeStored } from "../storage"
import type { DevicesDriver } from "./driver.ts"
import { advancePairingLetter, buildInitialPairings, type OutgoingLetter, signedFetch } from "./pairing.ts"
import {
  type AccountRecord,
  type ActivePairing,
  type ComputerRef,
  type ComputersLetter,
  type DevicesRecord,
  EMPTY_RECORD,
  LETTER_MODE_AUTH,
  LETTER_MODE_BASE,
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

const STORE_NAME = "your-devices"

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
  readonly getPushToken: () => Promise<string | null>
}

export interface DevicesPersistence {
  readonly read: () => string | null
  readonly write: (text: string) => void
}

export const defaultPersistence: DevicesPersistence = {
  read: () => readStored(STORE_NAME),
  write: (text) => writeStored(STORE_NAME, text),
}

export interface RemoveMissed {
  readonly deviceName: string
  readonly computers: readonly string[]
}

export interface DevicesSnapshot {
  readonly account: AccountRecord | null
  readonly serverPhones: readonly ServerPhone[]
  readonly trusted: Readonly<Record<string, TrustedPeer>>
  readonly pairings: readonly ActivePairing[]
  readonly removeMissed: RemoveMissed | null
  readonly serviceError: string | null
  readonly busy: boolean
  readonly waitingForComputers: boolean
}

export const NOT_SIGNED_IN: DevicesSnapshot = {
  account: null,
  serverPhones: [],
  trusted: {},
  pairings: [],
  removeMissed: null,
  serviceError: null,
  busy: false,
  waitingForComputers: false,
}

export type DevicesActions = Pick<
  DevicesStore,
  | "subscribe"
  | "getSnapshot"
  | "signIn"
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

const isUnreachable = (status: number): boolean => status === 0 || status >= 500

export class DevicesStore {
  record: DevicesRecord
  serverPhones: readonly ServerPhone[] = []
  removeMissed: RemoveMissed | null = null
  serviceError: string | null = null
  busy = false
  waitingForComputers = false
  snapshot: DevicesSnapshot
  readonly changes = listeners<[]>()
  syncInFlight: Promise<boolean> | null = null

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
    const { account, trusted, pairings } = this.record
    const { serverPhones, removeMissed, serviceError, busy, waitingForComputers } = this

    return { account, serverPhones, trusted, pairings, removeMissed, serviceError, busy, waitingForComputers }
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
    this.removeMissed = null
    this.serviceError = null
    this.waitingForComputers = false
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

  async sendLetter({ recipientId, sealed, ring }: OutgoingLetter): Promise<boolean> {
    const body = JSON.stringify({ sealed, ...(ring !== undefined && { ring }) })
    const result = await signedFetch(this.driver, "POST", `/phones/${recipientId}/letters`, body)

    if (!result.ok && isUnreachable(result.status)) this.fail(SERVICE_UNREACHABLE)

    return result.ok
  }

  async sendAll(letters: readonly OutgoingLetter[]): Promise<boolean> {
    for (const letter of letters) if (!(await this.sendLetter(letter))) return false

    return true
  }

  async signIn(news: boolean): Promise<boolean> {
    if (this.busy) return false

    return this.whileBusy(async () => {
      const { linkKey, sealKey, phoneId } = await this.driver.native.deviceIdentity(await this.driver.readLinkKey())
      const apple = await this.driver.native.signInWithApple(phoneId, news)

      if (apple === null) return false

      const pushToken = await this.bridge.getPushToken()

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

      this.mutate({ account: { phoneId, linkKey, sealKey, news: answer.news } })

      if (await this.sync()) await this.askOtherPhones()

      return true
    }).catch(() => this.fail(APPLE_FAILED))
  }

  async askOtherPhones(): Promise<void> {
    const { account, trusted, pairings } = this.record

    if (account === null) return

    const step = await buildInitialPairings(this.driver, account, this.serverPhones, trusted, pairings)

    if (step.outgoing.length === 0) return

    this.mutate({ pairings: step.pairings })
    await this.sendAll(step.outgoing)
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

    if (step.abortedPairId === undefined) this.mutate({ pairings: step.pairings })
    else this.reject(step.abortedPairId)

    await this.sendAll(step.outgoing)
  }

  finish(pairId: string): Pick<DevicesRecord, "pairings" | "finishedPairIds"> {
    return {
      pairings: this.record.pairings.filter((each) => each.pairId !== pairId),
      finishedPairIds: [...this.record.finishedPairIds, pairId].slice(-MAX_FINISHED_PAIR_IDS),
    }
  }

  reject(pairId: string): void {
    const finished = this.finish(pairId)

    this.mutate({ ...finished, ...(finished.pairings.length === 0 && { unopenedAuthLetters: [] }) })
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

    this.waitingForComputers = false

    this.changePeer(phoneId, (latest) => ({
      ...latest,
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

    const peer: TrustedPeer = {
      phoneId: pairing.peerPhoneId,
      linkKey: pairing.peerLinkKey,
      sealKey: pairing.peerSealKey,
      name: pairing.peerName,
      computers: {},
      pending: [],
      tooOld: [],
      theirPending: [],
      theirTooOld: [],
    }

    const own = this.bridge.listComputers().filter((computer) => computer.peer !== undefined)

    this.waitingForComputers = own.length === 0
    this.mutate({ ...this.finish(pairId), trusted: { ...this.record.trusted, [peer.phoneId]: peer } })

    await this.whileBusy(async () => {
      await this.admit(peer.phoneId, own, true)
      await this.openKeptLetters()

      if (this.waitingForComputers) await this.sync()
    })
  }

  async admit(phoneId: string, targets: readonly Computer[], tellAnyway = false): Promise<void> {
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

    if (changed === null || (admitted.length === 0 && !tellAnyway)) return

    if (await this.sendComputers(changed, admitted)) return

    this.changePeer(phoneId, (latest) => ({
      ...latest,
      pending: [
        ...without(latest.pending, targets),
        ...targets.flatMap((each) => (tooOld.includes(each) ? [] : [refOf(each)])),
      ],
    }))
  }

  async sendComputers(peer: TrustedPeer, admitted: readonly SharedComputer[]): Promise<boolean> {
    const letters: OutgoingLetter[] = []

    for (const json of packComputersLetters(
      this.driver.deviceName(),
      admitted,
      namesOf(peer.pending),
      namesOf(peer.tooOld),
    ))
      letters.push({
        recipientId: peer.phoneId,
        sealed: await this.driver.native.sealAuthLetter(json, peer.sealKey),
      })

    return this.sendAll(letters)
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
    const waits = ({ pending, tooOld }: TrustedPeer): boolean =>
      [...pending, ...tooOld].some(({ id }) => id === environmentId)

    if (!Object.values(this.record.trusted).some(waits) || !(await this.sync())) return

    const computer = this.bridge.listComputers().find(({ id }) => id === environmentId)

    if (computer === undefined) return

    for (const { id } of this.serverPhones) {
      const peer = this.record.trusted[id]

      if (peer !== undefined && waits(peer)) await this.admit(id, [computer])
    }
  }

  async removeDevice(phoneId: string): Promise<void> {
    if (this.record.account === null || this.busy) return

    this.removeMissed = null

    await this.whileBusy(async () => {
      const peer = this.record.trusted[phoneId]
      const left = Object.entries(peer?.computers ?? {})
      const missed: typeof left = []

      for (const entry of left) {
        const [environmentId, { deviceId }] = entry

        const removed =
          this.bridge.isConnected(environmentId) &&
          (await this.bridge.removeDevice({ environmentId, deviceId }).then(
            () => true,
            () => false,
          ))

        if (!removed) missed.push(entry)
      }

      if (peer !== undefined && missed.length > 0)
        this.removeMissed = { deviceName: peer.name, computers: missed.map(([, { name }]) => name) }

      const result = await signedFetch(this.driver, "DELETE", `/phones/${phoneId}`)

      if (!result.ok && result.status !== 404) {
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
