import path from "node:path"

import { Predicate, Schema, SchemaAST } from "effect"
import { HttpApi } from "effect/http-api"

import { VibestApi } from "../src/api.ts"

export const GO_ERRORS = path.join(import.meta.dirname, "..", "..", "..", "go", "api", "testdata", "errors.jsonl")

const GUIDANCE = new Set(["message", "action", "actionBy"])

type Json = string | number | boolean | null | ReadonlyArray<Json> | JsonObject

interface JsonObject {
  readonly [key: string]: Json
}

const literalJson = (literal: SchemaAST.LiteralValue): Json => (Predicate.isBigInt(literal) ? Number(literal) : literal)

const sample = (ast: SchemaAST.AST, name: string): Json => {
  if (SchemaAST.isString(ast) && ast.checks !== undefined) {
    const valid = Schema.is(Schema.make(ast))
    const value = [name, "00000000-0000-4000-8000-000000000001"].find(valid)

    if (value !== undefined) return value
  }

  if (SchemaAST.isNumber(ast)) return 1

  if (SchemaAST.isBoolean(ast)) return true

  if (SchemaAST.isNull(ast)) return null

  if (SchemaAST.isLiteral(ast)) return literalJson(ast.literal)

  if (SchemaAST.isUnion(ast)) return sample(ast.types.find((type) => !SchemaAST.isNull(type)) ?? ast.types[0]!, name)

  if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest].slice(0, 1).map((item) => sample(item, name))

  if (SchemaAST.isObjects(ast))
    return Object.fromEntries(ast.propertySignatures.map((p) => [String(p.name), sample(p.type, String(p.name))]))

  return `<${name}>`
}

type GuidedClass = Schema.Codec<object, unknown> & {
  readonly fields: Schema.Struct.Fields
  new (input: JsonObject): object
}

const isGuided = (schema: unknown): schema is GuidedClass =>
  Schema.isSchema(schema) && "fields" in schema && Predicate.isObject(schema.fields) && "actionBy" in schema.fields

const literals = (ast: SchemaAST.AST): ReadonlyArray<Json> =>
  SchemaAST.isLiteral(ast) ? [literalJson(ast.literal)] : SchemaAST.isUnion(ast) ? ast.types.flatMap(literals) : []

const instancesOf = (error: GuidedClass) => {
  const own = Object.fromEntries(Object.entries(error.fields).filter(([key]) => key !== "_tag" && !GUIDANCE.has(key)))
  const encoded = SchemaAST.toEncoded(Schema.Struct(own).ast)
  const base = sample(encoded, "")

  const choice = SchemaAST.isObjects(encoded)
    ? encoded.propertySignatures.find((p) => literals(p.type).length > 1)
    : undefined

  const variants =
    choice === undefined
      ? [base]
      : literals(choice.type).map((literal) => ({ ...Object(base), [String(choice.name)]: literal }))

  const required = SchemaAST.isObjects(encoded)
    ? encoded.propertySignatures.filter((p) => !SchemaAST.isOptional(p.type)).map((p) => String(p.name))
    : []

  return variants.map((variant) => {
    const candidates = [
      Object(variant),
      { ...Object(variant), message: "<message>" },
      {
        ...Object.fromEntries(Object.entries(Object(variant)).filter(([key]) => required.includes(key))),
        message: "<message>",
      },
    ]

    for (const candidate of candidates.slice(0, -1))
      try {
        return new error(candidate)
      } catch {}

    return new error(candidates.at(-1))
  })
}

export const renderErrorSamples = () => {
  const samples = new Map<string, string>()

  HttpApi.reflect(VibestApi, {
    onGroup: () => undefined,
    onEndpoint: ({ errors }) => {
      for (const [status, schemas] of errors)
        for (const schema of schemas)
          for (const declared of [schema, "schema" in schema ? schema.schema : schema])
            if (isGuided(declared))
              for (const instance of instancesOf(declared)) {
                const body = Schema.encodeSync(declared)(instance)
                samples.set(JSON.stringify(body), JSON.stringify({ status, body }))
              }
    },
  })

  return `${[...samples.values()].toSorted().join("\n")}\n`
}
