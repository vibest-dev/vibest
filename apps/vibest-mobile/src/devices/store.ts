import type { AddDeviceRequest, RemoveDeviceRequest } from "@vibest/app-api/api"
import { listeners } from "@vibest/app-api/listeners"
import { type Computer, PIPE_BASE } from "@vibest/app-api/pairing"
import type { Device } from "@vibest/schema/device"
import { Predicate } from "effect"

import { readStored, writeStored } from "../storage"
import type { DevicesDriver } from "./driver.ts"
import { advancePairingLetter, buildInitialPairings, signedFetch } from "./pairing.ts"
import {
  type AccountRecord,
  type ActivePairing,
  type ComputerRef,
  type ComputersLetter,
  type DevicesRecord,
  EMPTY_RECORD,
  type IncomingPending,
  LETTER_MODE_AUTH,
  LETTER_MODE_BASE,
  packComputersLetters,
  parseBaseLetter,
  parseComputersLetter,
  parseReadPhonesResponse,
  parseRecord,
  parseRenewResponse,
  parseSignInResponse,
  type ServerPhone,
  type SharedComputer,
  type TrustedPeer,
} from "./protocol.ts"

const STORE_NAME = "your-devices"

const MAX_FINISHED_PAIR_IDS = 100

const MAX_UNOPENED_LETTERS = 50

const SERVICE_UNREACHABLE = "Couldn't reach the account service."

export interface DevicesBridge {
  readonly listComputers: () => readonly Computer[]
  readonly isConnected: (environmentId: string) => boolean
  readonly addDevice: (request: AddDeviceRequest) => Promise<Device.Added>
  readonly removeDevice: (request: RemoveDeviceRequest) => Promise<void>
  readonly saveComputer: (computer: Computer) => Promise<void>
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
  readonly incomingPending: Readonly<Record<string, IncomingPending>>
  readonly incomingTooOld: Readonly<Record<string, readonly string[]>>
  readonly removeMissed: RemoveMissed | null
  readonly serviceError: string | null
  readonly busy: boolean
  readonly syncing: boolean
  readonly waitingForComputers: boolean
}

const dropKey = <T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(record).filter(([entryKey]) => entryKey !== key))

const refsFromMap = (map: ReadonlyMap<string, string>): readonly ComputerRef[] =>
  [...map.entries()].map(([id, name]) => ({ id, name }))

export class DevicesStore {
  record: DevicesRecord
  serverPhones: readonly ServerPhone[] = []
  removeMissed: RemoveMissed | null = null
  serviceError: string | null = null
  busy = false
  syncing = false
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
    return {
      account: this.record.account,
      serverPhones: this.serverPhones,
      trusted: this.record.trusted,
      pairings: this.record.pairings,
      incomingPending: this.record.incomingPending,
      incomingTooOld: this.record.incomingTooOld,
      removeMissed: this.removeMissed,
      serviceError: this.serviceError,
      busy: this.busy,
      syncing: this.syncing,
      waitingForComputers: this.waitingForComputers,
    }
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

  clearAccount(): void {
    this.record = EMPTY_RECORD
    this.serverPhones = []
    this.removeMissed = null
    this.serviceError = null
    this.waitingForComputers = false
    this.persistence.write(JSON.stringify(this.record))
    this.emit()
  }

  markFinished(pairId: string): readonly string[] {
    if (this.record.finishedPairIds.includes(pairId)) return this.record.finishedPairIds

    return [...this.record.finishedPairIds, pairId].slice(-MAX_FINISHED_PAIR_IDS)
  }

  async sendLetter(recipientId: string, sealed: string, ring?: string): Promise<boolean> {
    const body = JSON.stringify({ sealed, ...(ring !== undefined && { ring }) })
    const result = await signedFetch(this.driver, "POST", `/phones/${recipientId}/letters`, body)

    if (!result.ok && (result.status === 0 || result.status >= 500)) {
      this.serviceError = SERVICE_UNREACHABLE
      this.emit()
    }

    return result.ok
  }

  async signIn(news: boolean): Promise<boolean> {
    if (this.busy) return false

    this.busy = true
    this.serviceError = null
    this.emit()

    try {
      const identity = await this.driver.readIdentity()
      const apple = await this.driver.signInWithApple(identity.phoneId, news)

      if (apple === null) return false

      const pushToken = await this.bridge.getPushToken()

      const body = JSON.stringify({
        identityToken: apple.identityToken,
        linkKey: identity.linkKey,
        sealKey: identity.sealKey,
        ...(pushToken !== null && { pushToken }),
        news,
      })

      const result = await signedFetch(this.driver, "POST", "/signin", body)

      if (!result.ok) {
        this.serviceError = SERVICE_UNREACHABLE
        this.emit()

        return false
      }

      const parsed = parseSignInResponse(result.text)

      if (parsed === null) {
        this.serviceError = SERVICE_UNREACHABLE
        this.emit()

        return false
      }

      this.mutate({
        account: {
          personId: parsed.personId,
          phoneId: parsed.phoneId,
          linkKey: identity.linkKey,
          sealKey: identity.sealKey,
          news: parsed.news,
        },
      })

      await this.sync()
      await this.startPairingsWithUntrusted()

      return true
    } catch {
      this.serviceError = SERVICE_UNREACHABLE
      this.emit()

      return false
    } finally {
      this.busy = false
      this.emit()
    }
  }

  async startPairingsWithUntrusted(): Promise<void> {
    const account = this.record.account

    if (account === null) return

    const step = await buildInitialPairings(
      this.driver,
      account,
      this.serverPhones,
      this.record.trusted,
      this.record.pairings,
    )

    if (step.outgoing.length === 0) return

    this.mutate({ pairings: step.pairings })

    for (const letter of step.outgoing) await this.sendLetter(letter.recipientId, letter.sealed, letter.ring)
  }

  async renew(options: { readonly pushToken?: string | null; readonly news?: false } = {}): Promise<boolean> {
    const account = this.record.account

    if (account === null) return false

    const body = JSON.stringify({
      ...(options.pushToken !== undefined && { pushToken: options.pushToken }),
      ...(options.news !== undefined && { news: options.news }),
    })

    const result = await signedFetch(this.driver, "PATCH", "/phone", body)

    if (!result.ok) {
      if (result.status === 401) {
        this.clearAccount()

        return false
      }

      this.serviceError = SERVICE_UNREACHABLE
      this.emit()

      return false
    }

    const parsed = parseRenewResponse(result.text)

    this.serviceError = null

    if (parsed !== null) {
      this.mutate({
        account: {
          ...account,
          seenOn: parsed.seenOn,
          ...(options.news === false && { news: false }),
        },
      })
    } else {
      this.emit()
    }

    return true
  }

  sync(): Promise<boolean> {
    if (this.syncInFlight !== null) return this.syncInFlight

    const run = this.runSync().finally(() => {
      this.syncInFlight = null
    })

    this.syncInFlight = run

    return run
  }

  async runSync(): Promise<boolean> {
    const account = this.record.account

    if (account === null) return false

    this.syncing = true
    this.emit()

    try {
      const result = await signedFetch(this.driver, "GET", "/phones")

      if (!result.ok) {
        if (result.status === 401) {
          this.clearAccount()

          return false
        }

        this.serviceError = SERVICE_UNREACHABLE
        this.emit()

        return false
      }

      const parsed = parseReadPhonesResponse(result.text)

      if (parsed === null) {
        this.serviceError = SERVICE_UNREACHABLE
        this.emit()

        return false
      }

      this.serviceError = null
      this.serverPhones = parsed.phones

      const own = parsed.phones.find((phone) => phone.id === account.phoneId)

      if (own !== undefined && own.seenOn !== account.seenOn) {
        this.mutate({ account: { ...account, seenOn: own.seenOn } })
      } else {
        this.emit()
      }

      for (const letter of parsed.letters) await this.processIncomingLetter(letter.sealed)

      await this.tryOpenBufferedAuthLetters()

      return true
    } finally {
      this.syncing = false
      this.emit()
    }
  }

  async processIncomingLetter(sealed: string): Promise<void> {
    let mode: number

    try {
      mode = await this.driver.letterMode(sealed)
    } catch {
      return
    }

    if (mode === LETTER_MODE_BASE) {
      await this.processBaseLetter(sealed)

      return
    }

    if (mode === LETTER_MODE_AUTH) await this.processAuthLetter(sealed)
  }

  async processBaseLetter(sealed: string): Promise<void> {
    const account = this.record.account

    if (account === null) return

    let json: string

    try {
      json = await this.driver.openBaseLetter(sealed)
    } catch {
      return
    }

    const payload = parseBaseLetter(json)

    if (payload === null || this.record.finishedPairIds.includes(payload.pairId)) return

    const step = await advancePairingLetter(this.driver, account, this.serverPhones, this.record.pairings, payload)

    if (step === null) return

    this.mutate({
      pairings: step.pairings,
      ...(step.abortedPairId !== undefined && {
        finishedPairIds: this.markFinished(step.abortedPairId),
        unopenedAuthLetters: step.pairings.length === 0 ? [] : this.record.unopenedAuthLetters,
      }),
    })

    for (const letter of step.outgoing) await this.sendLetter(letter.recipientId, letter.sealed, letter.ring)
  }

  abortPairing(pairId: string): void {
    const nextPairings = this.record.pairings.filter((each) => each.pairId !== pairId)

    this.mutate({
      pairings: nextPairings,
      finishedPairIds: this.markFinished(pairId),
      unopenedAuthLetters: nextPairings.length === 0 ? [] : this.record.unopenedAuthLetters,
    })
  }

  async processAuthLetter(sealed: string): Promise<void> {
    const opened = await this.openWithTrusted(sealed)

    if (opened !== null) {
      await this.applyComputersLetter(opened.peer, opened.letter)

      return
    }

    if (this.record.pairings.length === 0) return

    this.mutate({
      unopenedAuthLetters: [...this.record.unopenedAuthLetters, sealed].slice(-MAX_UNOPENED_LETTERS),
    })
  }

  async openWithTrusted(
    sealed: string,
  ): Promise<{ readonly peer: TrustedPeer; readonly letter: ComputersLetter } | null> {
    const peers = Object.values(this.record.trusted)

    if (peers.length === 0) return null

    let opened

    try {
      opened = await this.driver.openAuthLetter(
        sealed,
        peers.map((peer) => peer.sealKey),
      )
    } catch {
      return null
    }

    if (opened === null) return null

    const peer = peers.find((each) => each.sealKey === opened.senderSealKey)

    if (peer === undefined) return null

    const letter = parseComputersLetter(opened.json)

    return letter === null ? null : { peer, letter }
  }

  async tryOpenBufferedAuthLetters(): Promise<void> {
    if (this.record.unopenedAuthLetters.length === 0) return

    const remaining: string[] = []

    for (const sealed of this.record.unopenedAuthLetters) {
      const opened = await this.openWithTrusted(sealed)

      if (opened === null) remaining.push(sealed)
      else await this.applyComputersLetter(opened.peer, opened.letter)
    }

    const nextBuffered = this.record.pairings.length === 0 ? [] : remaining

    if (nextBuffered.length !== this.record.unopenedAuthLetters.length) {
      this.mutate({ unopenedAuthLetters: nextBuffered })
    }
  }

  async applyComputersLetter(peer: TrustedPeer, letter: ComputersLetter): Promise<void> {
    const nextComputers = { ...peer.computers }

    for (const entry of letter.computers) {
      nextComputers[entry.environmentId] = entry.senderDeviceId

      await this.bridge.saveComputer({
        id: entry.environmentId,
        name: entry.name,
        url: PIPE_BASE,
        token: "",
        deviceId: entry.deviceId,
        peer: { publicKey: entry.publicKey, relays: entry.relays },
      })
    }

    const senderName = letter.name.slice(0, 80)

    const updatedPeer: TrustedPeer = {
      ...peer,
      name: senderName,
      computers: nextComputers,
    }

    const nextPending =
      letter.pending === undefined
        ? this.record.incomingPending
        : letter.pending.length === 0
          ? dropKey(this.record.incomingPending, peer.phoneId)
          : { ...this.record.incomingPending, [peer.phoneId]: { senderName, computers: letter.pending } }

    const nextTooOld =
      letter.tooOld === undefined
        ? this.record.incomingTooOld
        : letter.tooOld.length === 0
          ? dropKey(this.record.incomingTooOld, peer.phoneId)
          : { ...this.record.incomingTooOld, [peer.phoneId]: letter.tooOld }

    this.waitingForComputers = false

    this.mutate({
      trusted: { ...this.record.trusted, [peer.phoneId]: updatedPeer },
      incomingPending: nextPending,
      incomingTooOld: nextTooOld,
    })
  }

  saveTrustedFromPairing(pairId: string, role: "new" | "existing"): TrustedPeer | null {
    const pairing = this.record.pairings.find(
      (each) => each.pairId === pairId && each.role === role && each.stage === "confirm",
    )

    if (
      pairing === undefined ||
      pairing.peerLinkKey === undefined ||
      pairing.peerSealKey === undefined ||
      pairing.peerName === undefined
    )
      return null

    const peer: TrustedPeer = {
      phoneId: pairing.peerPhoneId,
      linkKey: pairing.peerLinkKey,
      sealKey: pairing.peerSealKey,
      name: pairing.peerName,
      trustedAt: this.driver.now(),
      computers: {},
      pendingComputers: [],
      needsUpgradeComputers: [],
    }

    this.mutate({
      trusted: { ...this.record.trusted, [peer.phoneId]: peer },
      pairings: this.record.pairings.filter((each) => each.pairId !== pairId),
      finishedPairIds: this.markFinished(pairId),
    })

    return peer
  }

  async allow(pairId: string): Promise<void> {
    const peer = this.saveTrustedFromPairing(pairId, "existing")

    if (peer === null) return

    this.busy = true
    this.emit()

    try {
      await this.admitPeerToComputers(peer.phoneId, this.bridge.listComputers(), true)
      await this.tryOpenBufferedAuthLetters()
    } finally {
      this.busy = false
      this.emit()
    }
  }

  reject(pairId: string): void {
    this.abortPairing(pairId)
  }

  async confirmSameNumber(pairId: string): Promise<void> {
    const peer = this.saveTrustedFromPairing(pairId, "new")

    if (peer === null) return

    this.busy = true
    this.waitingForComputers = true
    this.emit()

    try {
      await this.tryOpenBufferedAuthLetters()

      if (this.waitingForComputers) await this.sync()
    } finally {
      this.busy = false
      this.emit()
    }
  }

  async admitPeerToComputers(
    peerPhoneId: string,
    targets: readonly Computer[],
    alwaysSendLetter: boolean,
  ): Promise<void> {
    const peer = this.record.trusted[peerPhoneId]

    if (peer === undefined) return

    const shareable = targets.filter((computer) => computer.peer !== undefined)
    const nextComputers = { ...peer.computers }
    const pending = new Map(peer.pendingComputers.map((each) => [each.id, each.name]))
    const needsUpgrade = new Map(peer.needsUpgradeComputers.map((each) => [each.id, each.name]))
    const admitted: SharedComputer[] = []

    for (const computer of shareable) {
      if (computer.peer === undefined) continue

      if (!this.bridge.isConnected(computer.id)) {
        pending.set(computer.id, computer.name)
        continue
      }

      try {
        const added = await this.bridge.addDevice({
          environmentId: computer.id,
          computerName: computer.name,
          publicKey: peer.linkKey,
          name: peer.name,
        })

        nextComputers[computer.id] = added.deviceId
        pending.delete(computer.id)
        needsUpgrade.delete(computer.id)
        admitted.push({
          environmentId: computer.id,
          deviceId: added.deviceId,
          senderDeviceId: computer.deviceId,
          name: computer.name,
          publicKey: computer.peer.publicKey,
          relays: computer.peer.relays,
        })
      } catch (error) {
        if (error instanceof Error && Predicate.isTagged(error, "DeviceAddUnsupported")) {
          pending.delete(computer.id)
          needsUpgrade.set(computer.id, computer.name)
        } else {
          pending.set(computer.id, computer.name)
        }
      }
    }

    const updatedPeer: TrustedPeer = {
      ...peer,
      computers: nextComputers,
      pendingComputers: refsFromMap(pending),
      needsUpgradeComputers: refsFromMap(needsUpgrade),
    }

    this.mutate({ trusted: { ...this.record.trusted, [peerPhoneId]: updatedPeer } })

    if (admitted.length === 0 && !alwaysSendLetter) return

    const payloads = packComputersLetters(
      this.driver.deviceName(),
      admitted,
      [...pending.values()],
      [...needsUpgrade.values()],
    )

    for (const json of payloads) {
      const sealed = await this.driver.sealAuthLetter(json, peer.sealKey)

      await this.sendLetter(peer.phoneId, sealed)
    }
  }

  async shareComputer(computer: Computer): Promise<void> {
    if (this.record.account === null || computer.peer === undefined) return

    const trustedPeers = Object.values(this.record.trusted)

    if (trustedPeers.length === 0) return

    const ok = await this.sync()

    if (!ok) {
      const nextTrusted = { ...this.record.trusted }

      for (const peer of trustedPeers) {
        const pending = new Map(peer.pendingComputers.map((each) => [each.id, each.name]))

        pending.set(computer.id, computer.name)
        nextTrusted[peer.phoneId] = { ...peer, pendingComputers: refsFromMap(pending) }
      }

      this.mutate({ trusted: nextTrusted })

      return
    }

    const serverIds = new Set(this.serverPhones.map((phone) => phone.id))

    for (const peer of trustedPeers) {
      if (!serverIds.has(peer.phoneId)) continue

      await this.admitPeerToComputers(peer.phoneId, [computer], false)
    }
  }

  async onComputerConnected(environmentId: string): Promise<void> {
    if (this.record.account === null) return

    const computer = this.bridge.listComputers().find((each) => each.id === environmentId && each.peer !== undefined)

    if (computer === undefined || !this.bridge.isConnected(environmentId)) return

    const waitingPeers = Object.values(this.record.trusted).filter(
      (peer) =>
        peer.pendingComputers.some((each) => each.id === environmentId) ||
        peer.needsUpgradeComputers.some((each) => each.id === environmentId),
    )

    if (waitingPeers.length === 0) return

    const ok = await this.sync()

    if (!ok) return

    const serverIds = new Set(this.serverPhones.map((phone) => phone.id))

    for (const peer of waitingPeers) {
      if (!serverIds.has(peer.phoneId)) continue

      await this.admitPeerToComputers(peer.phoneId, [computer], true)
    }
  }

  async removeDevice(phoneId: string): Promise<RemoveMissed | null> {
    if (this.record.account === null || this.record.account.phoneId === phoneId || this.busy) return null

    this.busy = true
    this.removeMissed = null
    this.serviceError = null
    this.emit()

    try {
      const peer = this.record.trusted[phoneId]
      const deviceName = peer?.name ?? "Device"
      const computers = this.bridge.listComputers()
      const missed: string[] = []
      const remainingComputers: Record<string, string> = {}

      if (peer !== undefined) {
        for (const [environmentId, deviceId] of Object.entries(peer.computers)) {
          const name = computers.find((each) => each.id === environmentId)?.name ?? environmentId

          if (!this.bridge.isConnected(environmentId)) {
            missed.push(name)
            remainingComputers[environmentId] = deviceId
            continue
          }

          try {
            await this.bridge.removeDevice({ environmentId, deviceId })
          } catch {
            missed.push(name)
            remainingComputers[environmentId] = deviceId
          }
        }
      }

      const result = await signedFetch(this.driver, "DELETE", `/phones/${phoneId}`)

      if (!result.ok && result.status !== 404) {
        if (result.status === 401) {
          this.clearAccount()

          return null
        }

        this.serviceError = SERVICE_UNREACHABLE
        this.removeMissed = missed.length > 0 ? { deviceName, computers: missed } : null

        if (peer !== undefined) {
          this.mutate({
            trusted: { ...this.record.trusted, [phoneId]: { ...peer, computers: remainingComputers } },
          })
        } else {
          this.emit()
        }

        return this.removeMissed
      }

      this.serverPhones = this.serverPhones.filter((phone) => phone.id !== phoneId)
      this.removeMissed = missed.length > 0 ? { deviceName, computers: missed } : null

      this.mutate({
        trusted: dropKey(this.record.trusted, phoneId),
        pairings: this.record.pairings.filter((each) => each.peerPhoneId !== phoneId),
        incomingPending: dropKey(this.record.incomingPending, phoneId),
        incomingTooOld: dropKey(this.record.incomingTooOld, phoneId),
      })

      return this.removeMissed
    } finally {
      this.busy = false
      this.emit()
    }
  }

  async signOut(): Promise<boolean> {
    const account = this.record.account

    if (account === null || this.busy) return false

    this.busy = true
    this.serviceError = null
    this.emit()

    try {
      const result = await signedFetch(this.driver, "DELETE", `/phones/${account.phoneId}`)

      if (!result.ok && result.status !== 401 && result.status !== 404) {
        this.serviceError = SERVICE_UNREACHABLE
        this.emit()

        return false
      }

      this.clearAccount()

      return true
    } finally {
      this.busy = false
      this.emit()
    }
  }

  async deleteAccount(): Promise<boolean> {
    const account = this.record.account

    if (account === null || this.busy) return false

    this.busy = true
    this.serviceError = null
    this.emit()

    try {
      const apple = await this.driver.signInWithApple(null, false)

      if (apple === null) return false

      const result = await signedFetch(
        this.driver,
        "DELETE",
        "/account",
        JSON.stringify({ authorizationCode: apple.authorizationCode }),
      )

      if (!result.ok && result.status !== 401) {
        this.serviceError = SERVICE_UNREACHABLE
        this.emit()

        return false
      }

      this.clearAccount()

      return true
    } catch {
      this.serviceError = SERVICE_UNREACHABLE
      this.emit()

      return false
    } finally {
      this.busy = false
      this.emit()
    }
  }

  async turnOffNews(): Promise<boolean> {
    return this.renew({ news: false })
  }

  clearRemoveMissed(): void {
    if (this.removeMissed === null) return

    this.removeMissed = null
    this.emit()
  }
}
