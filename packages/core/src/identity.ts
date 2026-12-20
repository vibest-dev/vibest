import { Environment } from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, FileSystem, Layer, Option, type PlatformError, Schema } from "effect"
import { SecureRandom } from "effect/crypto"

import { PlatformNode } from "./effect/platform.ts"

export * as Identity from "./identity.ts"

export const HOST_ID_TIMEOUT = Duration.seconds(2)
export const MACHINE_ID_FILES = ["/etc/machine-id", "/var/lib/dbus/machine-id"] as const

export const IdentityFile = Schema.Struct({
  id: Environment.Id,
  name: Schema.String,
  machine_id: Schema.NullOr(Schema.String),
})

export type IdentityFile = typeof IdentityFile.Type

const IdentityJson = Schema.fromJsonString(IdentityFile)

export class HostFacts extends Context.Service<
  HostFacts,
  {
    readonly name: string
    readonly id: Effect.Effect<string | undefined>
    readonly pid: number
  }
>()("@vibest/HostFacts") {}

export const hostFactsNode = LayerNode.unbound(HostFacts)

export interface Interface {
  readonly id: Environment.Id
  readonly name: string
  readonly saveFingerprint?: Effect.Effect<void, PlatformError.PlatformError>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/VibestdIdentity") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const loaded = yield* loadIdentity(yield* Layout, yield* HostFacts)

    if (loaded.warning !== undefined) yield* Effect.logWarning(loaded.warning)

    return loaded.identity
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [hostFactsNode, PlatformNode.fileSystem, PlatformNode.layout, PlatformNode.secureRandom],
})

export class IdentityUnreadable extends Schema.TaggedError<IdentityUnreadable>()("IdentityUnreadable", {
  file: Schema.String,
  reason: Schema.Literals(["missing", "invalid", "different_host"]),
}) {
  override get message() {
    if (this.reason === "different_host")
      return `${this.file} belongs to another host. Stop both writers. Restore the home on its original host or use a fresh home for a clone.`

    const problem =
      this.reason === "missing" ? "is missing from a home with database files" : "is not a vibest identity file"

    return `${this.file} ${problem}: restore the matching identity and database together from a stopped home.`
  }
}

export const ioregUuid = (text: string) => /"IOPlatformUUID" = "([^"]+)"/.exec(text)?.[1]

export const shortHostName = (hostname: string) => hostname.split(".")[0] || hostname

export const readHostId = Effect.fn("Identity.readHostId")(
  function* (source: {
    readonly ioreg?: Effect.Effect<string, unknown> | undefined
    readonly files: ReadonlyArray<string>
  }) {
    if (source.ioreg !== undefined) return ioregUuid(yield* source.ioreg)
    const fs = yield* FileSystem.FileSystem

    for (const file of source.files) {
      const text = yield* fs.readFileString(file).pipe(Effect.option)
      const line = Option.getOrUndefined(text)?.split("\n")[0]?.trim()

      if (line) return line
    }

    return undefined
  },
  Effect.timeoutOrElse({ duration: HOST_ID_TIMEOUT, orElse: () => Effect.succeed(undefined) }),
  Effect.orElseSucceed(() => undefined),
)

const writeIdentity = (fs: FileSystem.FileSystem, file: string, pid: number, identity: IdentityFile) =>
  Effect.gen(function* () {
    const tmp = `${file}.${pid}.tmp`
    yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* fs.open(tmp, { flag: "w", mode: 0o600 })
        yield* handle.writeAll(new TextEncoder().encode(`${Schema.encodeSync(IdentityJson)(identity)}\n`))
        yield* handle.sync
      }),
    )
    yield* fs.rename(tmp, file)
  })

export const loadIdentity = Effect.fn("Identity.loadIdentity")(function* (
  layout: Layout["Service"],
  host: HostFacts["Service"],
) {
  const fs = yield* FileSystem.FileSystem
  const file = layout.identity

  const inspect = (path: string) =>
    fs.lstat(path).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))

  const existing = yield* inspect(file)
  const hostId = yield* host.id

  if (existing === undefined) {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      const info = yield* inspect(layout.database + suffix)

      if (info !== undefined && (info.type !== "File" || info.size > 0n))
        return yield* new IdentityUnreadable({ file, reason: "missing" })
    }

    const random = yield* SecureRandom.SecureRandom
    const id = Environment.Id.make(yield* random.uuidV4())
    const name = shortHostName(host.name)
    yield* writeIdentity(fs, file, host.pid, { id, name, machine_id: hostId ?? null })

    return {
      identity: { id, name },
      warning: hostId === undefined ? "host id unreadable: no fingerprint recorded" : undefined,
    }
  }

  if (existing.type !== "File") return yield* new IdentityUnreadable({ file, reason: "invalid" })

  const stored = yield* fs.readFileString(file).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(IdentityJson)),
    Effect.mapError(() => new IdentityUnreadable({ file, reason: "invalid" })),
  )

  const { id, name, machine_id } = stored

  if (hostId === undefined) return { identity: { id, name }, warning: "host id unreadable: identity kept" }

  if (machine_id !== null && machine_id !== hostId)
    return yield* new IdentityUnreadable({ file, reason: "different_host" })

  const identity: Interface = {
    id,
    name,
    ...(machine_id === null && {
      saveFingerprint: writeIdentity(fs, file, host.pid, { ...stored, machine_id: hostId }),
    }),
  }

  return { identity, warning: undefined }
})
