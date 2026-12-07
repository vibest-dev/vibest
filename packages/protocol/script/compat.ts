import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { Predicate } from "effect"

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
  readonly parameters?: ReadonlyArray<{ readonly name: string; readonly required?: boolean; readonly schema: Schema }>
  readonly requestBody?: Content
  readonly responses: Readonly<Record<string, Content>>
  readonly "x-cli"?: Cli | undefined
}

export interface Contract {
  readonly protocol: number
  readonly capabilities?: Readonly<Record<string, boolean>>
  readonly access?: Readonly<Record<string, string | ReadonlyArray<string>>>
  readonly openapi: {
    readonly paths: Readonly<Record<string, Readonly<Record<string, Operation>>>>
    readonly components?: { readonly schemas?: Readonly<Record<string, Schema>> }
  }
}

export interface Finding {
  readonly endpoint: string
  readonly where: string
  readonly change: string
  readonly breaking: boolean
  readonly why: string
  readonly newOptionalField: boolean
}

type Direction = "input" | "output"

interface Walk {
  readonly endpoint: string
  readonly old: Contract
  readonly next: Contract
  readonly found: Array<Finding>
  readonly seen: Set<string>
}

export const BOOTSTRAP: ReadonlySet<string> = new Set(["daemon.ping", "daemon.stop"])

const REFUSED = "a caller that sends it is refused"
const MISSING = "a reader that expects it fails"

const note = (walk: Walk, where: string, change: string, why = "", newOptionalField = false): void => {
  walk.found.push({ endpoint: walk.endpoint, where, change, breaking: why !== "", why, newOptionalField })
}

const widenedOutput = (walk: Walk, where: string, change: string) =>
  note(walk, where, change, "output enums and unions are closed: an older reader rejects the new value")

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
    const key = value === undefined ? typeOf(member) : `${tag} ${String(value)}`
    const unique = out.has(key) ? `${key} #${out.size}` : key

    out.set(unique, member)
  }

  return out
}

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

    if (direction === "output" && !wasRequired.has(name) && isRequired.has(name)) note(walk, field, "made required")
    compareSchema(walk, schema, now, direction, field)
  }

  for (const name of Object.keys(after).filter((name) => !(name in before))) {
    const field = at(where, name)

    if (direction === "input" && isRequired.has(name))
      note(walk, field, "new required field", "a caller that does not send it is refused")
    else note(walk, field, isRequired.has(name) ? "new field" : "new optional field", "", !isRequired.has(name))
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

  for (const [key, member] of oldKeyed) {
    const now = nextKeyed.get(key)

    if (now === undefined)
      direction === "input"
        ? note(walk, `${where} (${key})`, "variant removed", `input narrowed: ${REFUSED}`)
        : note(walk, `${where} (${key})`, "variant no longer returned")
    else compareSchema(walk, member, now, direction, `${where} (${key})`)
  }

  for (const key of [...nextKeyed.keys()].filter((key) => !oldKeyed.has(key)))
    direction === "input"
      ? note(walk, `${where} (${key})`, "new variant accepted")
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
  properties: Object.fromEntries((operation.parameters ?? []).map((parameter) => [parameter.name, parameter.schema])),
  required: (operation.parameters ?? []).filter((parameter) => parameter.required === true).map(({ name }) => name),
})

const bodies = (part: Content | undefined) =>
  new Map(Object.entries(part?.content ?? {}).map(([type, { schema }]) => [type, schema ?? {}] as const))

const compareBodies = (
  walk: Walk,
  old: Content | undefined,
  next: Content | undefined,
  direction: Direction,
  where: string,
) => {
  const before = bodies(old)
  const after = bodies(next)

  for (const [type, schema] of before) {
    const now = after.get(type)

    if (now === undefined)
      direction === "input"
        ? note(walk, where, `no longer accepts ${type}`, REFUSED)
        : note(walk, where, `no longer answers ${type}`, MISSING)
    else compareSchema(walk, schema, now, direction, where)
  }

  for (const type of [...after.keys()].filter((type) => !before.has(type)))
    direction === "input"
      ? note(walk, where, `also accepts ${type}`)
      : widenedOutput(walk, where, `new content type ${type}`)
}

const success = (code: string) => code.startsWith("2")

const errors = (operation: Operation, doc: Contract) =>
  new Map(
    Object.entries(operation.responses)
      .filter(([code]) => !success(code))
      .flatMap(([code, part]) =>
        [...bodies(part).values()].flatMap((schema) =>
          members(schema, doc).map(
            (member) => [String(member.properties?._tag?.enum?.[0] ?? `status ${code}`), member] as const,
          ),
        ),
      ),
  )

const compareResponses = (walk: Walk, old: Operation, next: Operation) => {
  for (const [code, part] of Object.entries(old.responses).filter(([code]) => success(code))) {
    const now = next.responses[code]
    const where = code === "200" ? "output" : `output ${code}`

    if (now === undefined) note(walk, where, `no longer answers ${code}`)
    else compareBodies(walk, part, now, "output", where)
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

const ADMITS = new Map([
  ["open", ["the CLI", "the UI", "any session", "a managing session", "the session itself", "a remote vibestd"]],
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
  const before = kinds(walk.old.access?.[walk.endpoint])
  const after = kinds(walk.next.access?.[walk.endpoint])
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

  const fields = [...(operation.parameters ?? []).map(({ name }) => name), ...Object.keys(body)].filter(
    (field) => field !== "request" && !(cli?.hide ?? []).includes(field) && !(cli?.args ?? []).includes(field),
  )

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

const compareCapabilities = (walk: Walk) => {
  const before = walk.old.capabilities ?? {}
  const after = walk.next.capabilities ?? {}

  for (const [name, on] of Object.entries(before))
    if (on && after[name] !== true)
      note(walk, name, "capability removed", "a caller that tests it no longer finds the feature")

  for (const name of Object.keys(after).filter((name) => before[name] !== true)) note(walk, name, "new capability")
}

export const compare = (old: Contract, next: Contract): ReadonlyArray<Finding> => {
  const found: Array<Finding> = []
  const seen = new Set<string>()
  const before = operations(old)
  const after = operations(next)

  compareCapabilities({ endpoint: "capabilities", old, next, found, seen })

  for (const [endpoint, { route, operation }] of before) {
    const walk = { endpoint, old, next, found, seen }
    const now = after.get(endpoint)

    if (now === undefined) {
      note(walk, route, "endpoint removed or renamed", "a caller of it is refused")
      continue
    }

    if (now.route !== route) note(walk, route, `moved to ${now.route}`, "a caller of the old route is refused")
    compareAccess(walk)
    compareSchema(walk, parameters(operation), parameters(now.operation), "input", "input")
    compareBodies(walk, operation.requestBody, now.operation.requestBody, "input", "input")
    compareResponses(walk, operation, now.operation)
    compareCli(walk, operation, now.operation)
  }

  for (const [endpoint, { route }] of after)
    if (!before.has(endpoint)) note({ endpoint, old, next, found, seen }, route, "new endpoint")

  return found
}

export interface Verdict {
  readonly findings: ReadonlyArray<Finding>
  readonly bumped: boolean
  readonly fails: boolean
}

const forbidden = (finding: Finding) => BOOTSTRAP.has(finding.endpoint) && !finding.newOptionalField

export const check = (old: Contract, next: Contract): Verdict => {
  const findings = compare(old, next)
  const bumped = next.protocol > old.protocol

  return {
    findings,
    bumped,
    fails: findings.some(forbidden) || (findings.some((finding) => finding.breaking) && !bumped),
  }
}

const remote = (contract: Contract, endpoint: string) => kinds(contract.access?.[endpoint]).includes("remote")

const line = (finding: Finding) =>
  `  ${finding.breaking ? "BREAKING" : "additive"} ${finding.endpoint} ${finding.where}: ${finding.change}${finding.why === "" ? "" : `; ${finding.why}`}`

export const report = (old: Contract, next: Contract, verdict: Verdict) => {
  const { findings, bumped } = verdict

  const groups = [
    ["Bootstrap endpoints (daemon.ping, daemon.stop), stable", (f: Finding) => BOOTSTRAP.has(f.endpoint)],
    [
      "Remote-callable endpoints",
      (f: Finding) => !BOOTSTRAP.has(f.endpoint) && (remote(old, f.endpoint) || remote(next, f.endpoint)),
    ],
    [
      "Other endpoints and capabilities",
      (f: Finding) => !BOOTSTRAP.has(f.endpoint) && !remote(old, f.endpoint) && !remote(next, f.endpoint),
    ],
  ] as const

  const breaking = findings.filter((finding) => finding.breaking).length

  const head = [
    `Protocol ${old.protocol} -> ${next.protocol} (${bumped ? "bumped" : "not bumped"}); ${breaking} breaking and ${findings.length - breaking} additive differences.`,
  ]

  const body = groups.flatMap(([title, member]) => {
    const list = findings.filter(member).toSorted((a, b) => Number(b.breaking) - Number(a.breaking))

    return list.length === 0 ? [] : ["", `${title}:`, ...list.map(line)]
  })

  const verdictLine = findings.some(forbidden)
    ? "FAIL: daemon.ping and daemon.stop are stable; only a new optional field may be added to them, even with a PROTOCOL bump."
    : verdict.fails
      ? "FAIL: breaking differences without a PROTOCOL bump. Make the change additive, or bump PROTOCOL in packages/schema/src/version.ts, run pnpm --filter @vibest/protocol contract and list these differences in the pull request."
      : bumped && breaking === 0
        ? "PASS. PROTOCOL was bumped with no breaking difference in openapi.json: the pull request must name the change of meaning that needs the bump."
        : bumped
          ? "PASS. PROTOCOL was bumped: list the breaking differences above in the pull request."
          : "PASS."

  return [...head, ...body, "", verdictLine].join("\n")
}

const OPENAPI = "packages/protocol/openapi.json"

if (import.meta.main) {
  const git = (...args: ReadonlyArray<string>) =>
    childProcess.execFileSync("git", args, { cwd: import.meta.dirname, encoding: "utf8", maxBuffer: 1 << 28 }).trim()

  const base = git("merge-base", "origin/main", "HEAD")
  const old: Contract = JSON.parse(git("show", `${base}:${OPENAPI}`))
  const next: Contract = JSON.parse(fs.readFileSync(path.join(git("rev-parse", "--show-toplevel"), OPENAPI), "utf8"))
  const verdict = check(old, next)

  console.log(
    `Contract diff: ${OPENAPI} at ${base.slice(0, 10)} (merge base of HEAD ${git("rev-parse", "--short=10", "HEAD")} and origin/main) against the working tree.`,
  )
  console.log(report(old, next, verdict))

  if (verdict.fails) process.exit(1)
}
