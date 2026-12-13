import { NO_RUNTIME_DETECTED } from "@vibest/schema/session"
import type { TerminalTarget } from "@vibest/schema/terminal"
import { Effect, Predicate } from "effect"

import type { Caller } from "./plugin/domains.ts"

export interface CallerHit {
  readonly id: string
  readonly name?: string
  readonly terminal: TerminalTarget | undefined
}

const shown = (id: string, name: string | undefined) => name ?? id

export type AttachPlace =
  | { readonly type: "terminal"; readonly runtime: string; readonly terminal: TerminalTarget }
  | { readonly type: "launch"; readonly runtime: string }
  | { readonly type: "undetected"; readonly message: string }
  | { readonly type: "refused"; readonly message: string }

export const attachPlace = (o: {
  readonly runtime: string | undefined
  readonly hits: ReadonlyArray<CallerHit>
  readonly loaded?: ReadonlyArray<string>
  readonly detach?: boolean | undefined
}): AttachPlace => {
  const named = (id: string) => o.hits.find((hit) => hit.id === id)

  if (o.runtime !== undefined) {
    if (o.detach === true) return { type: "launch", runtime: o.runtime }
    const hit = named(o.runtime)

    if (hit === undefined) return { type: "launch", runtime: o.runtime }

    return hit.terminal === undefined
      ? { type: "refused", message: `this ${shown(o.runtime, hit.name)} place could not be named` }
      : { type: "terminal", runtime: o.runtime, terminal: hit.terminal }
  }

  const chosen = o.hits[0]

  if (chosen === undefined)
    return {
      type: "undetected",
      message: `${NO_RUNTIME_DETECTED}; pass --runtime${o.loaded === undefined || o.loaded.length === 0 ? "" : ` (${o.loaded.join(", ")})`}`,
    }

  if (o.detach === true) return { type: "launch", runtime: chosen.id }

  return chosen.terminal === undefined
    ? {
        type: "refused",
        message: `${shown(chosen.id, chosen.name)} is detected in this environment, but its place could not be named; pass --runtime`,
      }
    : { type: "terminal", runtime: chosen.id, terminal: chosen.terminal }
}

const present = (keys: ReadonlyArray<string>, env: Readonly<Record<string, string | undefined>>) =>
  keys.every((key) => {
    const value = env[key]

    return value !== undefined && value !== ""
  })

export const callerKind = (
  specs: ReadonlyArray<Pick<Caller, "id" | "env">>,
  env: Readonly<Record<string, string | undefined>>,
) => specs.find((spec) => present(spec.env, env))?.id

export const specHits = (
  specs: ReadonlyArray<Pick<Caller, "id" | "name" | "env" | "terminal">>,
  env: Readonly<Record<string, string | undefined>>,
  runtime?: string,
  detach?: boolean,
) =>
  Effect.gen(function* () {
    const matches = specs.filter((spec) => present(spec.env, env))

    const chosen =
      detach === true ? undefined : runtime === undefined ? matches[0] : matches.find((hit) => hit.id === runtime)

    const terminal = chosen === undefined ? undefined : yield* chosen.terminal(env)

    return matches.map((hit): CallerHit => ({
      id: hit.id,
      ...(hit.name !== undefined && { name: hit.name }),
      terminal: hit === chosen ? terminal : undefined,
    }))
  })

export const filterCallerEnv = (
  specs: ReadonlyArray<{ readonly env: ReadonlyArray<string> }>,
  env: Readonly<Record<string, string | undefined>>,
) => {
  const out: Record<string, string | undefined> = {}

  for (const spec of specs) for (const key of spec.env) if (!(key in out) && env[key] !== undefined) out[key] = env[key]

  return out
}

const declared = (keys: ReadonlyArray<string>, env: Readonly<Record<string, string | undefined>>) => {
  const out: Record<string, string | undefined> = {}

  for (const key of keys) out[key] = env[key]

  return out
}

export type CallerTarget = { readonly target?: string } | { readonly refused: string }

export const callerTarget = (
  specs: ReadonlyArray<Pick<Caller, "id" | "env" | "target">>,
  env: Readonly<Record<string, string | undefined>>,
  runtime: string | undefined,
  named?: string,
): CallerTarget => {
  const id = runtime ?? callerKind(specs, env)
  const spec = specs.find((item) => item.id === id)

  if (spec === undefined || !Predicate.isFunction(spec.target)) {
    if (named === undefined) return {}

    return {
      refused:
        id === undefined
          ? `--runtime-session names a runtime's session; pass --runtime (${specs.map((item) => item.id).join(", ")})`
          : `--runtime ${id} does not take --runtime-session`,
    }
  }

  const target = spec.target(declared(spec.env, env), named)

  return target === undefined ? {} : { target }
}
