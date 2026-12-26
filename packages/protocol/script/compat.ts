import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { Effect, Option, Predicate } from "effect"

import { STABLE_CALLS } from "../src/access.ts"

export interface Schema {
  readonly type?: string
  readonly enum?: ReadonlyArray<string | number | boolean | null>
  readonly anyOf?: ReadonlyArray<Schema>
  readonly $ref?: string
  readonly properties?: Readonly<Record<string, Schema>>
  readonly required?: ReadonlyArray<string>
  readonly items?: Schema
  readonly prefixItems?: ReadonlyArray<Schema>
  readonly additionalProperties?: Schema | boolean
  readonly contentSchema?: Schema
  readonly pattern?: string
  readonly minLength?: number
  readonly maxLength?: number
  readonly minimum?: number
  readonly maximum?: number
  readonly exclusiveMinimum?: number
  readonly exclusiveMaximum?: number
  readonly minItems?: number
  readonly maxItems?: number
}

interface CliField {
  readonly name?: string
  readonly short?: string
}

interface Cli {
  readonly command: string
  readonly aliases?: ReadonlyArray<string>
  readonly args?: ReadonlyArray<string>
  readonly fields?: Readonly<Record<string, string | CliField>>
  readonly hide?: ReadonlyArray<string>
}

interface Content {
  readonly content?: Readonly<Record<string, { readonly schema?: Schema }>>
}

export interface Operation {
  readonly operationId: string
  readonly parameters?:
    | ReadonlyArray<{
        readonly name: string
        readonly in: string
        readonly required?: boolean
        readonly schema: Schema
      }>
    | undefined
  readonly requestBody?: Content | undefined
  readonly responses: Readonly<Record<string, Content>>
  readonly "x-cli"?: Cli | undefined
  readonly "x-vibest-access"?: string | ReadonlyArray<string> | undefined
  readonly "x-vibest-here"?: string | undefined
}

interface Document {
  readonly openapi: string
  readonly info: { readonly version: string; readonly "x-vibest-generation"?: number }
  readonly paths: Readonly<Record<string, Readonly<Record<string, Operation>>>>
  readonly components?: { readonly schemas?: Readonly<Record<string, Schema>> }
}

export interface Contract {
  readonly protocol: number
  readonly generation?: number
  readonly access?: Readonly<Record<string, string | ReadonlyArray<string>>>
  readonly here?: Readonly<Record<string, string>>
  readonly openapi: Pick<Document, "paths" | "components">
}

const isDocument = (read: Document | Contract): read is Document => Predicate.isString(read.openapi)

export const contractOf = (read: Document | Contract): Contract => {
  if (!isDocument(read)) return read
  const doc = read
  const all = Object.values(doc.paths).flatMap((methods) => Object.values(methods))

  return {
    protocol: Number(doc.info.version),
    ...(doc.info["x-vibest-generation"] !== undefined && { generation: doc.info["x-vibest-generation"] }),
    access: Object.fromEntries(all.map((operation) => [operation.operationId, operation["x-vibest-access"] ?? []])),
    here: Object.fromEntries(
      all.flatMap((operation) =>
        operation["x-vibest-here"] === undefined ? [] : [[operation.operationId, operation["x-vibest-here"]]],
      ),
    ),
    openapi: doc,
  }
}

export interface Finding {
  readonly endpoint: string
  readonly where: string
  readonly change: string
  readonly breaking: boolean
  readonly why: string
  readonly newOptionalField: boolean
  readonly missingFromOlder: boolean
}

type Direction = "input" | "output"

interface Walk {
  readonly endpoint: string
  readonly old: Contract
  readonly next: Contract
  readonly found: Array<Finding>
  readonly seen: Set<string>
}

const REFUSED = "a caller that sends it is refused"
const REMOVED = "endpoint removed or renamed"
const ADDED = "new endpoint"
const MISSING = "a reader that expects it fails"

const note = (
  walk: Walk,
  where: string,
  change: string,
  why = "",
  field: Partial<Pick<Finding, "newOptionalField" | "missingFromOlder">> = {},
): void => {
  walk.found.push({
    endpoint: walk.endpoint,
    where,
    change,
    breaking: why !== "",
    why,
    newOptionalField: false,
    missingFromOlder: false,
    ...field,
  })
}

const widenedOutput = (walk: Walk, where: string, change: string) =>
  note(walk, where, change, "output enums and unions are closed: an older reader rejects the new value")

const skipsUnknown = (walk: Walk, schema: Schema, where: string) =>
  (walk.endpoint === "event.subscribe" && where === "output.data") ||
  schema.$ref?.endsWith("/SessionMessagePart") === true

const resolve = (schema: Schema, doc: Contract): Schema =>
  schema.$ref === undefined
    ? schema
    : resolve(doc.openapi.components?.schemas?.[schema.$ref.split("/").at(-1) ?? ""] ?? {}, doc)

const members = (schema: Schema, doc: Contract): ReadonlyArray<Schema> => {
  const resolved = resolve(schema, doc)

  return resolved.anyOf === undefined ? [resolved] : resolved.anyOf.flatMap((member) => members(member, doc))
}

const typeOf = (schema: Schema) => schema.type ?? (schema.enum === undefined ? "any" : "enum")

const at = (where: string, name: string) => `${where}.${name}`

const discriminator = (all: ReadonlyArray<Schema>, walk: Walk) => {
  const objects = all.filter((member) => member.properties !== undefined)

  return Object.keys(objects[0]?.properties ?? {}).find((name) =>
    objects.every((member) => {
      const field = member.properties?.[name]

      return field !== undefined && resolve(field, walk.next).enum?.length === 1
    }),
  )
}

const keyed = (list: ReadonlyArray<Schema>, tag: string | undefined) => {
  const out = new Map<string, Schema>()

  for (const member of list) {
    const value = tag === undefined ? undefined : member.properties?.[tag]?.enum?.[0]
    const fields = member.properties === undefined ? "" : ` {${Object.keys(member.properties).toSorted().join(", ")}}`
    const key = value === undefined ? `${typeOf(member)}${fields}` : `${tag} ${String(value)}`
    const unique = out.has(key) ? `${key} #${out.size}` : key

    out.set(unique, member)
  }

  return out
}

const hasFieldsOf = ({ properties: old }: Schema, { properties: next }: Schema) =>
  old !== undefined && next !== undefined && Object.keys(old).every((name) => name in next)

const LOWER_BOUNDS = ["minLength", "minimum", "exclusiveMinimum", "minItems"] as const
const UPPER_BOUNDS = ["maxLength", "maximum", "exclusiveMaximum", "maxItems"] as const

const compareBounds = (walk: Walk, old: Schema, next: Schema, where: string) => {
  for (const bound of LOWER_BOUNDS) {
    const before = old[bound] ?? -Infinity
    const after = next[bound] ?? -Infinity

    if (after > before) note(walk, where, `${bound} raised to ${after}`, `input narrowed: ${REFUSED}`)

    if (after < before) note(walk, where, `${bound} lowered`)
  }

  for (const bound of UPPER_BOUNDS) {
    const before = old[bound] ?? Infinity
    const after = next[bound] ?? Infinity

    if (after < before) note(walk, where, `${bound} lowered to ${after}`, `input narrowed: ${REFUSED}`)

    if (after > before) note(walk, where, `${bound} raised`)
  }
}

const compareEnum = (walk: Walk, old: Schema, next: Schema, direction: Direction, where: string) => {
  const before = old.enum ?? []
  const after = next.enum ?? []
  const added = after.filter((value) => !before.includes(value)).map(String)
  const removed = before.filter((value) => !after.includes(value)).map(String)

  if (old.enum !== undefined && next.enum === undefined)
    return direction === "input"
      ? note(walk, where, "accepts any value, not only an enum")
      : widenedOutput(walk, where, "is no longer limited to an enum")

  if (old.enum === undefined && next.enum !== undefined)
    return direction === "input"
      ? note(walk, where, `now limited to ${after.join(", ")}`, `input narrowed: ${REFUSED}`)
      : note(walk, where, `now limited to ${after.join(", ")}`)

  if (added.length > 0)
    direction === "input"
      ? note(walk, where, `accepts new values ${added.join(", ")}`)
      : widenedOutput(walk, where, `new values ${added.join(", ")}`)

  if (removed.length > 0)
    direction === "input"
      ? note(walk, where, `no longer accepts ${removed.join(", ")}`, `input narrowed: ${REFUSED}`)
      : note(walk, where, `no longer returns ${removed.join(", ")}`)
}

const compareFields = (walk: Walk, old: Schema, next: Schema, direction: Direction, where: string) => {
  const before = old.properties ?? {}
  const after = next.properties ?? {}
  const wasRequired = new Set(old.required ?? [])
  const isRequired = new Set(next.required ?? [])

  for (const [name, schema] of Object.entries(before)) {
    const field = at(where, name)
    const now = after[name]

    if (now === undefined) {
      note(walk, field, "field removed or renamed", direction === "input" ? REFUSED : MISSING)
      continue
    }

    if (direction === "input" && !wasRequired.has(name) && isRequired.has(name))
      note(walk, field, "made required", "a caller that does not send it is refused")

    if (direction === "input" && wasRequired.has(name) && !isRequired.has(name)) note(walk, field, "made optional")

    if (direction === "output" && wasRequired.has(name) && !isRequired.has(name))
      note(walk, field, "made optional", "a reader that expects it to be present fails")

    if (direction === "output" && !wasRequired.has(name) && isRequired.has(name))
      note(walk, field, "made required", "", { missingFromOlder: true })
    compareSchema(walk, schema, now, direction, field)
  }

  for (const name of Object.keys(after).filter((name) => !(name in before))) {
    const field = at(where, name)

    if (direction === "input" && isRequired.has(name))
      note(walk, field, "new required field", "a caller that does not send it is refused")
    else if (isRequired.has(name)) note(walk, field, "new field", "", { missingFromOlder: true })
    else note(walk, field, "new optional field", "", { newOptionalField: true })
  }
}

const comparePattern = (walk: Walk, old: Schema, next: Schema, direction: Direction, where: string) =>
  direction === "output"
    ? note(walk, where, "format of an opaque id changed")
    : next.pattern === undefined
      ? note(walk, where, "pattern removed")
      : note(
          walk,
          where,
          `pattern changed to ${next.pattern}`,
          `input narrowed: ${REFUSED} with a value accepted before`,
        )

const extra = (schema: Schema) =>
  Predicate.isBoolean(schema.additionalProperties) ? undefined : schema.additionalProperties

const compareOne = (walk: Walk, old: Schema, next: Schema, direction: Direction, where: string): void => {
  const before = typeOf(old)
  const after = typeOf(next)

  if (before !== after) {
    if (direction === "input" && after === "any") return note(walk, where, "accepts any type")

    if (direction === "output" && before === "any") return note(walk, where, `narrowed to ${after}`)

    return note(
      walk,
      where,
      `type changed from ${before} to ${after}`,
      direction === "input" ? `${REFUSED} with the old type` : "a reader of the old type fails",
    )
  }

  compareEnum(walk, old, next, direction, where)

  if (direction === "input") compareBounds(walk, old, next, where)

  if (old.pattern !== next.pattern) comparePattern(walk, old, next, direction, where)

  if (old.properties !== undefined || next.properties !== undefined) compareFields(walk, old, next, direction, where)
  const oldExtra = extra(old)
  const nextExtra = extra(next)

  if (oldExtra !== undefined && nextExtra !== undefined)
    compareSchema(walk, oldExtra, nextExtra, direction, `${where}[*]`)

  if (old.items !== undefined && next.items !== undefined)
    compareSchema(walk, old.items, next.items, direction, `${where}[]`)

  if (old.contentSchema !== undefined && next.contentSchema !== undefined)
    compareSchema(walk, old.contentSchema, next.contentSchema, direction, where)

  for (const [index, item] of (old.prefixItems ?? []).entries()) {
    const now = next.prefixItems?.[index]

    if (now !== undefined) compareSchema(walk, item, now, direction, `${where}[${index}]`)
  }

  if ((old.prefixItems?.length ?? 0) !== (next.prefixItems?.length ?? 0))
    note(walk, where, "tuple length changed", direction === "input" ? REFUSED : "a reader of the old shape fails")
}

const compareSchema = (walk: Walk, old: Schema, next: Schema, direction: Direction, where: string): void => {
  if (old.$ref !== undefined && next.$ref !== undefined) {
    const key = `${old.$ref} ${next.$ref} ${direction}`

    if (walk.seen.has(key)) return
    walk.seen.add(key)
  }

  const before = members(old, walk.old)
  const after = members(next, walk.next)
  const wasNull = before.some((member) => member.type === "null")
  const isNull = after.some((member) => member.type === "null")

  if (!wasNull && isNull)
    direction === "input"
      ? note(walk, where, "now accepts null")
      : note(walk, where, "made nullable", "a reader that expects a value fails")

  if (wasNull && !isNull)
    direction === "input"
      ? note(walk, where, "no longer accepts null", `input narrowed: ${REFUSED}`)
      : note(walk, where, "no longer null")

  const oldValues = before.filter((member) => member.type !== "null")
  const nextValues = after.filter((member) => member.type !== "null")
  const [onlyOld] = oldValues
  const [onlyNext] = nextValues

  if (oldValues.length === 1 && nextValues.length === 1 && onlyOld !== undefined && onlyNext !== undefined)
    return compareOne(walk, onlyOld, onlyNext, direction, where)

  const tag = discriminator([...oldValues, ...nextValues], walk)
  const oldKeyed = keyed(oldValues, tag)
  const nextKeyed = keyed(nextValues, tag)
  const paired = new Set(oldKeyed.keys())

  const grownFrom = (member: Schema) =>
    [...nextKeyed].find(([key, now]) => !paired.has(key) && hasFieldsOf(member, now))?.[0]

  for (const [key, member] of oldKeyed) {
    const same = tag !== undefined || nextKeyed.has(key) ? key : (grownFrom(member) ?? key)
    const now = nextKeyed.get(same)
    paired.add(same)

    if (now === undefined)
      direction === "input"
        ? note(walk, `${where} (${key})`, "variant removed", `input narrowed: ${REFUSED}`)
        : note(walk, `${where} (${key})`, "variant no longer returned")
    else compareSchema(walk, member, now, direction, `${where} (${key})`)
  }

  for (const key of [...nextKeyed.keys()].filter((key) => !paired.has(key)))
    direction === "input"
      ? note(walk, `${where} (${key})`, "new variant accepted")
      : skipsUnknown(walk, next, where)
        ? note(walk, `${where} (${key})`, "new variant, which a reader that does not know it skips")
        : widenedOutput(walk, `${where} (${key})`, "new variant")
}

const operations = (contract: Contract) =>
  new Map(
    Object.entries(contract.openapi.paths).flatMap(([route, methods]) =>
      Object.entries(methods).map(
        ([method, operation]) =>
          [operation.operationId, { route: `${method.toUpperCase()} ${route}`, operation }] as const,
      ),
    ),
  )

const parameters = (operation: Operation): Schema => ({
  type: "object",
  properties: Object.fromEntries(
    (operation.parameters ?? []).map((parameter) => [`${parameter.in} ${parameter.name}`, parameter.schema]),
  ),
  required: (operation.parameters ?? [])
    .filter((parameter) => parameter.required === true)
    .map((parameter) => `${parameter.in} ${parameter.name}`),
})

const NO_BODY: Schema = { type: "object", properties: {} }

const requestBody = (operation: Operation) => Object.values(operation.requestBody?.content ?? {})[0]?.schema ?? NO_BODY

const bodies = (part: Content | undefined) =>
  new Map(Object.entries(part?.content ?? {}).map(([type, { schema }]) => [type, schema ?? {}] as const))

const compareOutputs = (walk: Walk, old: Content | undefined, next: Content | undefined, where: string) => {
  const before = bodies(old)
  const after = bodies(next)

  for (const [type, schema] of before) {
    const now = after.get(type)

    if (now === undefined) note(walk, where, `no longer answers ${type}`, MISSING)
    else compareSchema(walk, schema, now, "output", where)
  }

  for (const type of [...after.keys()].filter((type) => !before.has(type)))
    widenedOutput(walk, where, `new content type ${type}`)
}

const success = (code: string) => code.startsWith("2")

const errorKey = (code: string, member: Schema) => {
  const tag = member.properties?._tag?.enum?.[0]

  return tag === undefined ? `status ${code}` : `${code} ${String(tag)}`
}

const errors = (operation: Operation, doc: Contract) => {
  const found = new Map<string, Schema>()

  for (const [code, part] of Object.entries(operation.responses)) {
    if (success(code)) continue

    for (const schema of bodies(part).values())
      for (const member of members(schema, doc)) {
        const base = errorKey(code, member)
        const key = found.has(base) ? `${base} #${found.size}` : base

        found.set(key, member)
      }
  }

  return found
}

const compareResponses = (walk: Walk, old: Operation, next: Operation) => {
  for (const [code, part] of Object.entries(old.responses).filter(([code]) => success(code))) {
    const now = next.responses[code]
    const where = code === "200" ? "output" : `output ${code}`

    if (now === undefined) note(walk, where, `no longer answers ${code}`)
    else compareOutputs(walk, part, now, where)
  }

  for (const code of Object.keys(next.responses).filter((code) => success(code) && !(code in old.responses)))
    note(walk, `output ${code}`, "new success status", "a reader that does not expect it fails")

  const before = errors(old, walk.old)
  const after = errors(next, walk.next)

  for (const [tag, schema] of before) {
    const now = after.get(tag)

    if (now === undefined)
      note(walk, `error ${tag}`, "no longer returned", "a caller that handles this tag no longer sees it")
    else compareSchema(walk, schema, now, "output", `error ${tag}`)
  }

  for (const tag of [...after.keys()].filter((tag) => !before.has(tag))) note(walk, `error ${tag}`, "new error")
}

const kinds = (level: string | ReadonlyArray<string> | undefined): ReadonlyArray<string> =>
  level === undefined ? [] : [level].flat()

const accessOf = (contract: Contract, endpoint: string) => {
  const declared = kinds(contract.access?.[endpoint])

  return contract.here === undefined || endpoint in contract.here || declared.includes("remote")
    ? declared
    : [...declared, "remote"]
}

const ADMITS = new Map([
  ["open", ["the CLI", "the UI", "any session", "a managing session", "the session itself"]],
  ["user", ["the CLI", "the UI"]],
  ["cli", ["the CLI"]],
  ["agent", ["the CLI", "the UI", "any session", "a managing session", "the session itself"]],
  ["owner", ["the CLI", "the UI", "a managing session"]],
  ["session", ["any session", "a managing session", "the session itself"]],
  ["self", ["the session itself"]],
  ["remote", ["a remote vibestd"]],
])

const admitted = (level: ReadonlyArray<string>) => new Set(level.flatMap((kind) => ADMITS.get(kind) ?? [kind]))

const compareAccess = (walk: Walk) => {
  const before = accessOf(walk.old, walk.endpoint)
  const after = accessOf(walk.next, walk.endpoint)
  const now = admitted(after)
  const lost = [...admitted(before)].filter((caller) => !now.has(caller))
  const change = `from ${before.join(", ")} to ${after.join(", ")}`

  if (lost.length > 0) note(walk, "access", `narrowed ${change}`, `${lost.join(" and ")}, admitted before, is refused`)
  else if (before.join() !== after.join()) note(walk, "access", `widened ${change}`)
}

const kebab = (field: string) => field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

const flags = (operation: Operation, doc: Contract) => {
  const cli = operation["x-cli"]
  const body = members(bodies(operation.requestBody).get("application/json") ?? {}, doc)[0]?.properties ?? {}

  const fields = [
    ...(operation.parameters ?? []).filter((parameter) => parameter.in !== "header").map(({ name }) => name),
    ...Object.keys(body),
  ].filter((field) => field !== "request" && !(cli?.hide ?? []).includes(field) && !(cli?.args ?? []).includes(field))

  return fields.flatMap((field) => {
    const entry = cli?.fields?.[field]
    const named = entry === undefined || Predicate.isString(entry) ? {} : entry

    return [`--${named.name ?? kebab(field)}`, ...(named.short === undefined ? [] : [`-${named.short}`])]
  })
}

const compareCli = (walk: Walk, old: Operation, next: Operation) => {
  const before = old["x-cli"]
  const after = next["x-cli"]

  if (before === undefined) return after === undefined || note(walk, "cli", `new command vibest ${after.command}`)

  const names = [after?.command, ...(after?.aliases ?? [])]

  for (const name of [before.command, ...(before.aliases ?? [])].filter((name) => !names.includes(name)))
    note(walk, "cli", `command vibest ${name} removed or renamed`, "a script that runs it fails at the parser")

  if (after === undefined) return

  if ((before.args ?? []).join() !== (after.args ?? []).join())
    note(
      walk,
      "cli",
      `positional arguments changed from [${(before.args ?? []).join(", ")}] to [${(after.args ?? []).join(", ")}]`,
      "a script that passes the old arguments fails",
    )

  const oldFlags = flags(old, walk.old)
  const nextFlags = flags(next, walk.next)

  for (const flag of oldFlags.filter((flag) => !nextFlags.includes(flag)))
    note(walk, "cli", `flag ${flag} removed or renamed`, "a script that uses it fails at the parser")

  for (const flag of nextFlags.filter((flag) => !oldFlags.includes(flag))) note(walk, "cli", `new flag ${flag}`)
}

export const compare = (old: Contract, next: Contract): ReadonlyArray<Finding> => {
  const found: Array<Finding> = []
  const before = operations(old)
  const after = operations(next)

  for (const [endpoint, { route, operation }] of before) {
    const walk = { endpoint, old, next, found, seen: new Set<string>() }
    const now = after.get(endpoint)

    if (now === undefined) {
      note(walk, route, REMOVED, endpoint.startsWith("experimental.") ? "" : "a caller of it is refused")
      continue
    }

    if (now.route !== route) note(walk, route, `moved to ${now.route}`, "a caller of the old route is refused")
    compareAccess(walk)
    compareSchema(walk, parameters(operation), parameters(now.operation), "input", "input")

    if (operation.requestBody !== undefined && now.operation.requestBody === undefined)
      note(walk, "input", "no longer reads a request body")
    else compareSchema(walk, requestBody(operation), requestBody(now.operation), "input", "input")
    compareResponses(walk, operation, now.operation)
    compareCli(walk, operation, now.operation)
  }

  for (const [endpoint, { route }] of after)
    if (!before.has(endpoint)) note({ endpoint, old, next, found, seen: new Set() }, route, ADDED)

  return found
}

export interface Verdict {
  readonly findings: ReadonlyArray<Finding>
  readonly fails: boolean
}

const FROZEN: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  ["server.ping", ["version", "protocol", "pid", "instance", "command", "capabilities", "update.latest", "generation"]],
  ["server.stop", []],
  ["server.upgrade", ["version"]],
])

const frozen = ({ endpoint, where }: Finding) => {
  if (!where.startsWith("output.")) return true
  const field = where.slice("output.".length).replaceAll(/\[[^\]]*\]| \([^()]*\)/gu, "")

  return (FROZEN.get(endpoint) ?? []).some(
    (kept) => field === kept || field.startsWith(`${kept}.`) || kept.startsWith(`${field}.`),
  )
}

const forbidden = (finding: Finding) =>
  STABLE_CALLS.has(finding.endpoint) && finding.change !== ADDED && !finding.newOptionalField && frozen(finding)

const remote = (contract: Contract, endpoint: string) => accessOf(contract, endpoint).includes("remote")

const betweenEnvironments = (old: Contract, next: Contract) => (finding: Finding) =>
  (finding.breaking || finding.missingFromOlder) &&
  finding.change !== REMOVED &&
  !forbidden(finding) &&
  (remote(old, finding.endpoint) || remote(next, finding.endpoint))

const raised = (old: Contract, next: Contract) => (next.generation ?? 0) > (old.generation ?? 0)

export const check = (old: Contract, next: Contract): Verdict => {
  const findings = compare(old, next)

  return {
    findings,
    fails:
      findings.some(forbidden) ||
      (findings.some((finding) => finding.breaking) && next.protocol <= old.protocol) ||
      (findings.some(betweenEnvironments(old, next)) && !raised(old, next)),
  }
}

export const report = (old: Contract, next: Contract, { findings, fails }: Verdict) => {
  const bumped = next.protocol > old.protocol
  const breaking = findings.filter((finding) => finding.breaking)

  const marker = (endpoint: string) =>
    STABLE_CALLS.has(endpoint) ? " [stable]" : remote(old, endpoint) || remote(next, endpoint) ? " [remote]" : ""

  const apart = betweenEnvironments(old, next)

  const lines = findings
    .toSorted((a, b) => Number(b.breaking) - Number(a.breaking) || Number(apart(b)) - Number(apart(a)))
    .map(
      (finding) =>
        `  ${finding.breaking ? "BREAKING" : apart(finding) ? "BREAKING between releases" : "additive"}${marker(finding.endpoint)} ${finding.endpoint} ${finding.where}: ${finding.change}${finding.why === "" ? "" : `; ${finding.why}`}`,
    )

  const verdict = findings.some(forbidden)
    ? "FAIL: a part of server.ping, server.stop or server.upgrade that an older release decides on changed (FROZEN; .agents/rules/protocol-versioning.md rule 4); only a new optional field may be added there, even with a PROTOCOL bump."
    : breaking.length > 0 && !bumped
      ? "FAIL: breaking differences without a PROTOCOL bump. Make the change additive, or bump PROTOCOL in packages/schema/src/version.ts, run pnpm --filter @vibest/protocol contract and list these differences in the pull request."
      : fails
        ? "FAIL: a breaking difference on a remote-callable endpoint that both releases offer, without a GENERATION raise. Make it additive (a new answer field is optional in the release that adds it), rename the endpoint (another environment sees it absent), or raise GENERATION in packages/protocol/src/protocol.ts: environments on the two releases then refuse to connect."
        : bumped && breaking.length === 0
          ? "PASS. PROTOCOL was bumped with no breaking difference in openapi.json: the pull request must name the change of meaning that needs the bump."
          : bumped
            ? "PASS. PROTOCOL was bumped: list the breaking differences above in the pull request."
            : "PASS."

  return [
    `Protocol ${old.protocol} -> ${next.protocol} (${bumped ? "bumped" : "not bumped"}), generation ${old.generation ?? "none"} -> ${next.generation ?? "none"}; ${breaking.length} breaking (${breaking.filter((finding) => marker(finding.endpoint) === " [remote]").length} on remote-callable endpoints) and ${findings.length - breaking.length} additive differences. [stable]: server.ping, server.stop or server.upgrade; [remote]: remote-callable.`,
    ...lines,
    "",
    verdict,
  ].join("\n")
}

const OPENAPI = "packages/protocol/openapi.json"

if (import.meta.main) {
  const git = (...args: ReadonlyArray<string>) =>
    childProcess
      .execFileSync("git", args, {
        cwd: import.meta.dirname,
        encoding: "utf8",
        maxBuffer: 1 << 28,
        stdio: ["ignore", "pipe", "ignore"],
      })
      .trim()

  const base = Effect.runSync(Effect.option(Effect.try(() => git("merge-base", "origin/main", "HEAD"))))

  if (Option.isNone(base)) {
    console.log(
      "Contract diff: no merge base of HEAD and origin/main in this checkout (shallow clone, or no origin/main); fetch origin main with history and run it again.",
    )
    process.exit(1)
  }

  const old = contractOf(JSON.parse(git("show", `${base.value}:${OPENAPI}`)))
  const next = contractOf(JSON.parse(fs.readFileSync(path.join(git("rev-parse", "--show-toplevel"), OPENAPI), "utf8")))
  const verdict = check(old, next)

  console.log(
    `Contract diff: ${OPENAPI} at ${base.value.slice(0, 10)} (merge base of HEAD ${git("rev-parse", "--short=10", "HEAD")} and origin/main) against the working tree.`,
  )
  console.log(report(old, next, verdict))

  if (verdict.fails) process.exit(1)
}
