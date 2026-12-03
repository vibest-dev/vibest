import { InvalidRequestError } from "@vibest/schema/error"
import type { Credential as Schemas, ServiceUnavailableError } from "@vibest/schema/provider"
import { type Entry, type Info, SecretNotFoundError } from "@vibest/schema/secret"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, FileSystem, Layer, Match, Option, Path, Predicate, Schema } from "effect"
import { Digest } from "effect/crypto"

import { PlatformNode } from "../effect/platform.ts"
import { Redact } from "./redact.ts"
import { SecretStore } from "./store.ts"

export * as Secret from "./secret.ts"

export const AUTH_PREFIX = "auth/"

export interface SetInput {
  readonly name: Entry["name"]
  readonly value: string
  readonly description: string | undefined
}

export interface Interface {
  readonly list: Effect.Effect<ReadonlyArray<Info>, ServiceUnavailableError>
  readonly reveal: (name: string) => Effect.Effect<string, SecretNotFoundError | ServiceUnavailableError>
  readonly set: (input: SetInput) => Effect.Effect<void, ServiceUnavailableError>
  readonly remove: (name: string) => Effect.Effect<void, SecretNotFoundError | ServiceUnavailableError>
  readonly known: Effect.Effect<ReadonlyArray<Redact.Known>, ServiceUnavailableError>
  readonly redact: (text: string) => string
  readonly redactJson: (text: string) => string
  readonly resolve: (text: string) => Effect.Effect<string, InvalidRequestError | ServiceUnavailableError>
  readonly read: (file: string) => Effect.Effect<string, InvalidRequestError | ServiceUnavailableError>
  readonly write: (
    file: string,
    content: string,
  ) => Effect.Effect<{ readonly restored: number }, InvalidRequestError | ServiceUnavailableError>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Secret") {}

const missingMessage = (missing: ReadonlyArray<string>) =>
  [
    `Secret "${missing[0]}" not found. Ask the user to run in a terminal of their own: ${setCommand(missing[0]!)}`,
    ...missing.slice(1).map((name) => `Also missing: "${name}": ${setCommand(name)}`),
  ].join("\n")

const setCommand = (name: string) =>
  name.startsWith(AUTH_PREFIX) ? `vibest auth login ${name.slice(AUTH_PREFIX.length)}` : `vibest secret set ${name}`

const clientSecretOf = Schema.decodeUnknownOption(
  Schema.Struct({ clientInfo: Schema.Struct({ clientSecret: Schema.String }) }),
)

const valuesOf = (name: string, value: Schemas.Value): ReadonlyArray<Redact.Known> =>
  Match.value(value).pipe(
    Match.discriminatorsExhaustive("type")({
      key: ({ key }) => [{ name, value: key }],
      oauth: ({ access, refresh, metadata }) => [
        { name, value: access },
        { name, value: refresh },
        ...Option.match(clientSecretOf(metadata), {
          onNone: () => [],
          onSome: ({ clientInfo }) => [{ name, value: clientInfo.clientSecret }],
        }),
      ],
      external: () => [],
    }),
  )

const withEscaped = (known: Redact.Known): ReadonlyArray<Redact.Known> => {
  const escaped = JSON.stringify(known.value).slice(1, -1)

  return escaped === known.value ? [known] : [known, { name: known.name, value: escaped }]
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json))

const redactStrings = (value: Schema.Json, redact: (text: string) => string): Schema.Json => {
  if (Predicate.isString(value)) return redact(value)

  if (value === null || Predicate.isNumber(value) || Predicate.isBoolean(value)) return value
  const pairs = Object.entries(value)
  const redacted = pairs.map(([key, item]) => [redact(key), redactStrings(item, redact)] as const)

  if (redacted.every(([key, item], index) => key === pairs[index]?.[0] && item === pairs[index]?.[1])) return value

  return Array.isArray(value) ? redacted.map(([, item]) => item) : Object.fromEntries(redacted)
}

const invalid = (message: string) => new InvalidRequestError({ message })

const notFound = (name: string) => new SecretNotFoundError({ name, message: `Secret not found: ${name}` })

export const make = Effect.gen(function* () {
  const store = yield* SecretStore.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const digest = yield* Digest.Digest

  const hashesOf = (values: ReadonlyArray<string>) =>
    Effect.forEach(values, (value) =>
      digest
        .digestHex(Digest.sha256, new TextEncoder().encode(value))
        .pipe(Effect.map((hex) => [value, hex.slice(0, 8)] as const)),
    ).pipe(
      Effect.map((pairs) => {
        const byValue = new Map(pairs)

        return (value: string) => byValue.get(value) ?? ""
      }),
    )

  const activeKeysIn = (document: SecretStore.Document) =>
    document.credentials.flatMap((entry) =>
      entry.active && entry.value.type === "key"
        ? [{ name: `${AUTH_PREFIX}${entry.integrationID}`, description: entry.label, value: entry.value.key }]
        : [],
    )

  const activeKeys = store.read.pipe(Effect.map(activeKeysIn))

  const list = Effect.gen(function* () {
    const { secrets } = yield* store.read
    const keys = yield* activeKeys

    return [
      ...secrets.map(({ name, description, updatedAt }) => ({ name, description, updatedAt })),
      ...keys.map(({ name, description }) => ({ name, description })),
    ]
  })

  const reveal = Effect.fn("Secret.reveal")(function* (name: string) {
    const stored = name.startsWith(AUTH_PREFIX) ? yield* activeKeys : (yield* store.read).secrets
    const found = stored.find((entry) => entry.name === name)

    if (found === undefined) return yield* notFound(name)

    return found.value
  })

  const set = Effect.fn("Secret.set")(function* (input: SetInput) {
    const updatedAt = yield* Clock.currentTimeMillis

    yield* store.update((document) => {
      const previous = document.secrets.find((entry) => entry.name === input.name)
      const description = input.description ?? previous?.description
      const entry: Entry = { name: input.name, value: input.value, description, updatedAt }
      const secrets = [...document.secrets.filter((existing) => existing.name !== input.name), entry]

      return Effect.succeed([{ ...document, secrets }, undefined] as const)
    })
  })

  const remove = Effect.fn("Secret.remove")(function* (name: string) {
    yield* store.update((document) =>
      document.secrets.some((entry) => entry.name === name)
        ? Effect.succeed([
            { ...document, secrets: document.secrets.filter((entry) => entry.name !== name) },
            undefined,
          ] as const)
        : Effect.fail(notFound(name)),
    )
  })

  const knownIn = ({ secrets, credentials: saved }: SecretStore.Document): ReadonlyArray<Redact.Known> => [
    ...secrets.map(({ name, value }) => ({ name, value })),
    ...saved.flatMap((entry) => valuesOf(`${AUTH_PREFIX}${entry.integrationID}`, entry.value)),
  ]

  const known = store.read.pipe(Effect.map(knownIn))

  const redact = (text: string) => Redact.replaceKnown(text, knownIn(store.snapshot()).flatMap(withEscaped))

  const redactJson = (text: string) =>
    Option.match(decodeJson(text), {
      onNone: () => redact(text),
      onSome: (value) => {
        const redacted = redactStrings(value, redact)

        return redacted === value ? text : JSON.stringify(redacted)
      },
    })

  yield* store.read.pipe(Effect.ignore)

  const absolute = (file: string) =>
    path.isAbsolute(file) ? Effect.succeed(file) : Effect.fail(invalid(`Expected an absolute path: ${file}`))

  const readFile = (file: string) =>
    fs.readFileString(file).pipe(Effect.mapError(() => invalid(`Could not read ${file}`)))

  const restorableIn = (document: SecretStore.Document) =>
    new Map([...document.secrets, ...activeKeysIn(document)].map(({ name, value }) => [name, value] as const))

  const read = Effect.fn("Secret.read")(function* (file: string) {
    const content = yield* readFile(yield* absolute(file))
    const document = yield* store.read
    const restorable = restorableIn(document)
    const all = knownIn(document)
    const unrestorable = all.filter(({ name, value }) => restorable.get(name) !== value)
    const hashOf = yield* hashesOf(unrestorable.map(({ value }) => value))

    const replaced = Redact.replaceKnown(content, [
      ...all.filter(({ name, value }) => restorable.get(name) === value),
      ...unrestorable.map(({ value }) => ({ name: `UNVAULTED:sha256:${hashOf(value)}`, value })),
    ])

    return Redact.redactUnvaulted(replaced, yield* hashesOf(Redact.unvaultedValues(replaced)))
  })

  const restoreNamed = Effect.fn("Secret.restoreNamed")(function* (content: string) {
    const restorable = restorableIn(yield* store.read)

    const named = Redact.restore(content, (name) => restorable.get(name))

    if (named.missing.length > 0) return yield* invalid(missingMessage(named.missing))

    return named
  })

  const resolve = (text: string) =>
    text.includes(Redact.PREFIX) ? restoreNamed(text).pipe(Effect.map((named) => named.content)) : Effect.succeed(text)

  const write = Effect.fn("Secret.write")(function* (file: string, content: string) {
    const target = yield* absolute(file)
    const named = yield* restoreNamed(content)

    const existing = Redact.hasUnvaulted(named.content) ? yield* readFile(target) : ""

    const candidates = [
      ...Redact.unvaultedValues(existing),
      ...(yield* known).flatMap(({ value }) => (existing.includes(value) ? [value] : [])),
    ]

    const unvaulted = Redact.restoreUnvaulted(named.content, candidates, yield* hashesOf(candidates))

    if (unvaulted.unmatched.length > 0)
      return yield* invalid(
        `${target} no longer holds the value of UNVAULTED:sha256:${unvaulted.unmatched[0]}. Ask the user to store it with vibest secret set <name>, then use its placeholder`,
      )

    yield* fs
      .writeFileString(target, unvaulted.content, { mode: 0o600 })
      .pipe(Effect.mapError(() => invalid(`Could not write ${target}`)))

    return { restored: named.restored.length + unvaulted.restored }
  })

  return Service.of({ list, reveal, set, remove, known, redact, redactJson, read, write, resolve })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SecretStore.node, PlatformNode.fileSystem, PlatformNode.path, PlatformNode.digest],
})
