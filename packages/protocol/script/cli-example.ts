import { Predicate, Schema } from "effect"

type Json = Schema.Json

export interface ExampleField {
  readonly name: string
  readonly required: boolean
  readonly schema: Json | undefined
  readonly kind: string
  readonly list: boolean
  readonly choices: ReadonlyArray<string>
}

const isObject = (value: Json | undefined): value is Schema.JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value)

const member = (value: Json | undefined, key: string): Json | undefined => (isObject(value) ? value[key] : undefined)

const text = (value: Json | undefined): string | undefined => (Predicate.isString(value) ? value : undefined)

const resolve = (root: Json, schema: Json | undefined): Json | undefined => {
  const ref = text(member(schema, "$ref"))

  return ref === undefined ? schema : member(member(member(root, "components"), "schemas"), ref.split("/").at(-1)!)
}

const kebab = (name: string) => name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

const flag = (name: string) => (name === "environmentId" ? "--environment" : `--${kebab(name)}`)

const placeholder = (name: string) => `<${kebab(name)}>`

const exampleValue = (root: Json, schema: Json | undefined, name: string, depth: number): Json => {
  if (depth > 6) return placeholder(name)

  const node = resolve(root, schema) ?? schema
  const anyOf = member(node, "anyOf")

  if (Array.isArray(anyOf)) {
    for (const branch of anyOf) {
      const resolved = resolve(root, branch) ?? branch

      if (member(resolved, "type") !== "null") return exampleValue(root, branch, name, depth + 1)
    }
  }

  const enums = member(node, "enum")

  if (Array.isArray(enums) && enums.length > 0) {
    const value = enums[0]

    if (value === "true") return true

    if (value === "false") return false

    return Predicate.isString(value) || Predicate.isNumber(value) ? value : placeholder(name)
  }

  const type = text(member(node, "type"))

  if (type === "integer" || type === "number") return 1

  if (type === "boolean") return true

  if (type === "array") return [exampleValue(root, member(node, "items"), name, depth + 1)]

  const properties = member(node, "properties")

  if (type === "object" || isObject(properties)) {
    const out: { [key: string]: Json } = {}

    if (isObject(properties)) {
      const required = member(node, "required")
      const keys: Array<string> = []

      if (Array.isArray(required)) for (const key of required) if (Predicate.isString(key)) keys.push(key)

      if (keys.length === 0) keys.push(properties.type === undefined ? (Object.keys(properties)[0] ?? "") : "type")

      for (const key of keys) if (key !== "") out[key] = exampleValue(root, properties[key], key, depth + 1)
    }

    return out
  }

  return placeholder(name)
}

const SHOWN_OPTIONAL = new Set(["location[project]"])

export const commandExample = (
  root: Json,
  id: string,
  fields: ReadonlyArray<ExampleField>,
  body: Json | undefined,
): string => {
  const parts = [`vibest api ${id}`]
  const data: { [key: string]: Json } = {}

  for (const field of fields) {
    if (!field.required && !SHOWN_OPTIONAL.has(field.name)) continue

    if (field.kind === "JSON") {
      data[field.name] = exampleValue(root, field.schema, field.name, 0)
      continue
    }

    const name = flag(field.name)

    if (field.kind === "Bool" && !field.list) {
      parts.push(name)
      continue
    }

    const value =
      field.choices.length > 0
        ? field.choices[0]!
        : field.kind === "Int" || field.kind === "Number"
          ? "1"
          : placeholder(field.name)

    parts.push(name, value)
  }

  const bodyNode = resolve(root, body) ?? body
  const union = Array.isArray(member(bodyNode, "anyOf")) && member(bodyNode, "properties") === undefined

  if (union) parts.push("--data", `'${JSON.stringify(exampleValue(root, body, "body", 0))}'`)
  else if (Object.keys(data).length > 0) parts.push("--data", `'${JSON.stringify(data)}'`)

  return parts.join(" ")
}
