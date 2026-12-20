import { ConfigConcurrency } from "@vibest/schema/config/concurrency"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Option, Predicate, Result, Schema, Stream, SubscriptionRef } from "effect"

export * as Admission from "./admission.ts"

export interface Rules {
  readonly max: number | undefined
  readonly problems: ReadonlyArray<string>
  readonly unsupported: ReadonlyArray<string>
}

const SELECTORS = ["harness", "agent"] as const

const NO_RULES: Rules = { max: undefined, problems: [], unsupported: [] }

const isRule = (rule: Schema.Json): rule is Schema.JsonObject => Predicate.isObject(rule) && !Array.isArray(rule)

const selectorProblem = (rule: Schema.JsonObject, label: string): string | undefined => {
  const notText = SELECTORS.filter((name) => rule[name] !== undefined && !Predicate.isString(rule[name]))

  if (notText.length > 0) return `${label} has ${notText.join(" and ")} that is not text; it is not applied`

  if (SELECTORS.some((name) => rule[name] !== undefined))
    return `${label}: rules with harness or agent are not supported yet; it is not applied`

  return undefined
}

const ruleProblem = (rule: Schema.Json, label: string): string => {
  if (!isRule(rule)) return `${label} is not an object such as { "max": 4 }; it is not applied`

  const selected = selectorProblem(rule, label)

  if (selected !== undefined) return selected

  const unknown = Object.keys(rule).filter((field) => field !== "max")

  if (unknown.length > 0) return `${label} has unknown fields: ${unknown.join(", ")}; it is not applied`

  return `${label} needs max as a positive integer; it is not applied`
}

export const rulesOf = (raw: Schema.Json | undefined): Rules => {
  if (raw === undefined) return NO_RULES

  if (!Array.isArray(raw))
    return {
      ...NO_RULES,
      problems: ['"concurrency" is not a list of rules such as [{ "max": 4 }]; no rule is applied'],
    }
  const problems: Array<string> = []
  const maxima: Array<number> = []

  raw.forEach((rule: Schema.Json, i: number) => {
    const label = `concurrency rule ${i + 1} ${JSON.stringify(rule)}`
    const decoded = Schema.decodeUnknownResult(ConfigConcurrency.Rule, { onExcessProperty: "error" })(rule)

    if (Result.isSuccess(decoded)) maxima.push(decoded.success.max)
    else problems.push(ruleProblem(rule, label))
  })

  return { max: maxima.length === 0 ? undefined : Math.min(...maxima), problems, unsupported: [] }
}

export const make = Effect.gen(function* () {
  const current = yield* SubscriptionRef.make(NO_RULES)
  const limit = Effect.map(SubscriptionRef.get(current), (rules) => rules.max)

  return {
    rules: SubscriptionRef.get(current),
    limit,
    limits: SubscriptionRef.changes(current).pipe(
      Stream.map((rules) => rules.max),
      Stream.changes,
    ),
    configure: Effect.fn("Admission.configure")((raw: Schema.Json | undefined) =>
      SubscriptionRef.updateSome(current, (rules) => {
        const next = rulesOf(raw)

        return JSON.stringify(next) === JSON.stringify(rules) ? Option.none() : Option.some(next)
      }),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Admission") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [] })
