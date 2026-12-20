import fs from "node:fs"
import path from "node:path"

import { Predicate } from "effect"

import { normalized } from "../shared.mjs"

const RULES = ".agents/rules/effect.md"
const CORE = "@vibest/core"
const ITEMS = "[A-Z][A-Za-z0-9]*(/[A-Z][A-Za-z0-9]*)?"
const KEYED = new Set(["Service", "Reference"])
const names = new Map()

const packageOf = (dir) => {
  if (names.has(dir)) return names.get(dir)
  const manifest = path.join(dir, "package.json")
  const parent = path.dirname(dir)

  const name = fs.existsSync(manifest)
    ? JSON.parse(fs.readFileSync(manifest, "utf8")).name
    : parent === dir
      ? undefined
      : packageOf(parent)

  names.set(dir, name)

  return name
}

const prefixOf = (name) => (name === CORE ? "@vibest/" : `@vibest/${name.replace(/^@vibest\//, "")}/`)

const keyOf = (node) => {
  const callee = node.callee
  const first = node.arguments[0]

  if (first?.type !== "Literal" || !Predicate.isString(first.value)) return undefined

  if (
    callee.type === "CallExpression" &&
    callee.callee.type === "MemberExpression" &&
    !callee.callee.computed &&
    callee.callee.property.name === "Service"
  )
    return first

  if (callee.type === "MemberExpression" && !callee.computed && KEYED.has(callee.property.name)) return first

  return undefined
}

const nodeNameOf = (node) => {
  const callee = node.callee
  const first = node.arguments[0]

  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.object.type !== "Identifier" ||
    callee.object.name !== "LayerNode" ||
    callee.property.name !== "make" ||
    first?.type !== "ObjectExpression"
  )
    return undefined

  const name = first.properties.find(
    (property) => property.type === "Property" && !property.computed && property.key.name === "name",
  )

  return name?.value.type === "Literal" && Predicate.isString(name.value.value) ? name.value : undefined
}

export const serviceKey = {
  create(context) {
    const name = packageOf(path.dirname(normalized(context)))

    if (!Predicate.isString(name)) return {}
    const prefix = prefixOf(name)
    const pattern = new RegExp(`^${prefix.replaceAll("/", "\\/")}${ITEMS}$`)
    const message = `An Effect service key or LayerNode name is "${prefix}<Name>[/<Item>]" for its package ${name} (${RULES}).`

    return {
      CallExpression(node) {
        const key = keyOf(node) ?? nodeNameOf(node)

        if (key && !pattern.test(key.value)) context.report({ node: key, message })
      },
    }
  },
}
