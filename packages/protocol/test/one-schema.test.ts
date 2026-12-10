import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { Predicate, Schema, SchemaAST } from "effect"
import { HttpApi } from "effect/http-api"

import { VibestApi } from "../src/api.ts"
import { PageCursor } from "../src/page.ts"

const SCHEMA_SOURCE = path.join(import.meta.dirname, "../../schema/src")
const BASELINE = path.join(import.meta.dirname, "../../../tools/oxlint/protocol/baseline.txt")

const exported = async () => {
  const asts = new Set<SchemaAST.AST>()
  const seen = new Set<object>()

  const collect = (values: ReadonlyArray<unknown>, depth: number): void => {
    for (const value of values)
      if (Schema.isSchema(value)) asts.add(value.ast)
      else if (depth > 0 && Predicate.isObject(value) && !seen.has(value)) {
        seen.add(value)
        collect(Object.values(value), depth - 1)
      }
  }

  for (const name of fs.readdirSync(SCHEMA_SOURCE).filter((file) => file.endsWith(".ts")))
    collect(Object.values(await import(path.join(SCHEMA_SOURCE, name))), 2)

  return asts
}

const isPage = (schema: Schema.Top) =>
  Schema.isSchema(schema) && "fields" in schema && (schema.fields as { cursor?: Schema.Top }).cursor === PageCursor

const unwrapped = (schema: Schema.Top): Schema.Top =>
  Predicate.hasProperty(schema, "schema") && Schema.isSchema(schema.schema) ? unwrapped(schema.schema) : schema

const answered = (success: Schema.Top): ReadonlyArray<SchemaAST.AST> => {
  if (Predicate.hasProperty(success, "events")) {
    const data = (success.events as { fields: { data: Schema.Top & { readonly to?: Schema.Top } } }).fields.data

    return [unwrapped(data.to ?? data).ast]
  }

  const schema = unwrapped(success)

  if (isPage(schema)) {
    const items = (schema as Schema.Struct<{ data: Schema.Top }>).fields.data.ast

    return SchemaAST.isArrays(items) ? items.rest : [items]
  }

  return [schema.ast]
}

const EMPTY = new Set(["Void", "Undefined", "Null"])

describe("one schema", () => {
  it("every endpoint answers a schema packages/schema exports, unwrapped from a page or a stream", async () => {
    const schemas = await exported()

    const baseline = new Set(
      fs
        .readFileSync(BASELINE, "utf8")
        .split("\n")
        .filter((line) => line.startsWith("contract ")),
    )

    const offenders: Array<string> = []

    HttpApi.reflect(VibestApi, {
      onGroup: () => undefined,
      onEndpoint: ({ endpoint }) => {
        const own = [...endpoint.success].flatMap(answered).filter((ast) => !EMPTY.has(ast._tag) && !schemas.has(ast))

        if (own.length > 0) offenders.push(`contract ${endpoint.identifier}`)
      },
    })

    assert.deepStrictEqual(
      offenders.filter((line) => !baseline.has(line)),
      [],
      "these answers are defined outside packages/schema",
    )
    assert.deepStrictEqual(
      [...baseline].filter((line) => !offenders.includes(line)),
      [],
      "these baseline lines are fixed: delete them",
    )
  })
})
