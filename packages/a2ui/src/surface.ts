import type { Schema } from "effect"

import { FUNCTIONS } from "./components.ts"

export type Json = Schema.Json

type Data = { [key: string]: Json }

type Fn = (typeof FUNCTIONS)[number]

type Dynamic =
  | { readonly kind: "literal"; readonly value: string | number | boolean | null }
  | { readonly kind: "path"; readonly path: string }
  | { readonly kind: "call"; readonly name: Fn; readonly args: ReadonlyMap<string, Dynamic> }
  | { readonly kind: "list"; readonly items: readonly Dynamic[] }

interface Laid {
  readonly id: string
  readonly grow: boolean
}

interface Check {
  readonly condition: Dynamic
  readonly message: string
}

interface Option {
  readonly label: Dynamic
  readonly value: string
}

type Component = Laid &
  (
    | {
        readonly type: "Column" | "Row"
        readonly children: readonly string[]
        readonly align: string | null
        readonly justify: string | null
      }
    | { readonly type: "Card"; readonly child: string }
    | { readonly type: "Divider" }
    | { readonly type: "Text"; readonly text: Dynamic; readonly caption: boolean }
    | {
        readonly type: "Button"
        readonly child: string
        readonly primary: boolean
        readonly reply: Dynamic | null
        readonly checks: readonly Check[]
      }
    | {
        readonly type: "TextField"
        readonly label: Dynamic
        readonly value: Dynamic
        readonly placeholder: Dynamic
        readonly long: boolean
        readonly checks: readonly Check[]
      }
    | { readonly type: "CheckBox"; readonly label: Dynamic; readonly value: Dynamic; readonly checks: readonly Check[] }
    | {
        readonly type: "ChoicePicker"
        readonly label: Dynamic
        readonly value: Dynamic
        readonly many: boolean
        readonly chips: boolean
        readonly options: readonly Option[]
        readonly checks: readonly Check[]
      }
  )

export interface Surface {
  readonly components: ReadonlyMap<string, Component>
  readonly data: Data
}

export interface Choice {
  readonly label: string
  readonly value: string
  readonly on: boolean
}

export type Drawn =
  | {
      readonly kind: "column" | "row"
      readonly grow: boolean
      readonly align: string | null
      readonly justify: string | null
      readonly children: readonly Drawn[]
    }
  | { readonly kind: "card"; readonly grow: boolean; readonly child: Drawn }
  | { readonly kind: "divider" }
  | {
      readonly kind: "text"
      readonly id: string
      readonly grow: boolean
      readonly caption: boolean
      readonly text: string
    }
  | {
      readonly kind: "button"
      readonly id: string
      readonly label: string
      readonly primary: boolean
      readonly blocked: string | null
      readonly reply: string | null
    }
  | {
      readonly kind: "field"
      readonly id: string
      readonly grow: boolean
      readonly label: string
      readonly long: boolean
      readonly value: string
      readonly placeholder: string
      readonly path: string | null
      readonly error: string | null
    }
  | {
      readonly kind: "check"
      readonly id: string
      readonly label: string
      readonly on: boolean
      readonly path: string | null
      readonly error: string | null
    }
  | {
      readonly kind: "choice"
      readonly id: string
      readonly grow: boolean
      readonly label: string
      readonly many: boolean
      readonly chips: boolean
      readonly path: string | null
      readonly options: readonly Choice[]
      readonly error: string | null
    }

export type FieldNode = Extract<Drawn, { kind: "field" }>

const isText = (value: Json | undefined): value is string => typeof value === "string"

const isList = (value: Json | undefined): value is readonly Json[] => Array.isArray(value)

const isData = (value: Json | undefined): value is Data =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isScalar = (value: Json | undefined): value is string | number | boolean | null =>
  value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean"

const FUNCTION_NAMES: ReadonlySet<string> = new Set(FUNCTIONS)

const isFunction = (name: string): name is Fn => FUNCTION_NAMES.has(name)

const isParsed = <T>(item: T | null): item is T => item !== null

const allParsed = <T>(items: readonly (T | null)[]): T[] | null =>
  items.every(isParsed) ? items.filter(isParsed) : null

const PATH_IN_TEXT = /\$\{(\/[^}]*)\}/g

const NOTHING: Dynamic = { kind: "literal", value: null }

const dynamicOf = (value: Json | undefined): Dynamic | null => {
  if (value === undefined) return NOTHING

  if (isScalar(value)) return { kind: "literal", value }

  if (isList(value)) {
    const items = allParsed(value.map(dynamicOf))

    return items === null ? null : { kind: "list", items }
  }

  if (isText(value["@path"])) return { kind: "path", path: value["@path"] }

  const name = value["@call"]
  const args = value.args

  if (!isText(name) || !isFunction(name) || !isData(args)) return null

  const parsed = allParsed(
    Object.entries(args).map(([key, arg]): [string, Dynamic] | null => {
      const each = dynamicOf(arg)

      return each === null ? null : [key, each]
    }),
  )

  return parsed === null ? null : { kind: "call", name, args: new Map(parsed) }
}

const textOr = (value: Json | undefined, fallback: string | null): string | null => (isText(value) ? value : fallback)

const replyOf = (action: Json | undefined): Dynamic | null | "refused" => {
  if (action === undefined) return null

  const event = isData(action) && Object.keys(action).length === 1 ? action.event : undefined

  return isData(event) && event.name === "reply" && event.userMessage !== undefined
    ? (dynamicOf(event.userMessage) ?? "refused")
    : "refused"
}

const checkOf = (check: Json): Check | null => {
  const condition = isData(check) ? dynamicOf(check.condition) : null

  return condition === null || !isData(check)
    ? null
    : { condition, message: isText(check.message) ? check.message : "" }
}

const checksOf = (raw: Data): readonly Check[] | null =>
  isList(raw["@checks"]) ? allParsed(raw["@checks"].map(checkOf)) : raw["@checks"] === undefined ? [] : null

const optionOf = (option: Json): Option | null => {
  const label = isData(option) && isText(option.value) ? dynamicOf(option.label) : null

  return label === null || !isData(option) || !isText(option.value) ? null : { label, value: option.value }
}

const componentOf = (raw: Json): Component | null => {
  if (!isData(raw) || !isText(raw.id)) return null

  const laid: Laid = { id: raw.id, grow: raw.weight !== undefined }

  switch (raw.component) {
    case "Column":
    case "Row": {
      const children = isList(raw.children) ? allParsed(raw.children.map((child) => textOr(child, null))) : null

      return children === null
        ? null
        : {
            ...laid,
            type: raw.component,
            children,
            align: textOr(raw.align, null),
            justify: textOr(raw.justify, null),
          }
    }

    case "Card":
      return isText(raw.child) ? { ...laid, type: "Card", child: raw.child } : null

    case "Divider":
      return { ...laid, type: "Divider" }

    case "Text": {
      const text = dynamicOf(raw.text)

      return text === null ? null : { ...laid, type: "Text", text, caption: raw.variant === "caption" }
    }

    case "Button": {
      const reply = replyOf(raw.action)
      const checks = checksOf(raw)

      return reply === "refused" || checks === null || !isText(raw.child)
        ? null
        : { ...laid, type: "Button", child: raw.child, primary: raw.variant === "primary", reply, checks }
    }

    case "TextField": {
      const label = dynamicOf(raw.label)
      const value = dynamicOf(raw.value)
      const placeholder = dynamicOf(raw.placeholder)
      const checks = checksOf(raw)

      return label === null || value === null || placeholder === null || checks === null
        ? null
        : { ...laid, type: "TextField", label, value, placeholder, long: raw.variant === "longText", checks }
    }

    case "CheckBox": {
      const label = dynamicOf(raw.label)
      const value = dynamicOf(raw.value)
      const checks = checksOf(raw)

      return label === null || value === null || checks === null
        ? null
        : { ...laid, type: "CheckBox", label, value, checks }
    }

    case "ChoicePicker": {
      const label = dynamicOf(raw.label)
      const value = dynamicOf(raw.value)
      const options = isList(raw.options) ? allParsed(raw.options.map(optionOf)) : null
      const checks = checksOf(raw)

      return label === null || value === null || options === null || checks === null
        ? null
        : {
            ...laid,
            type: "ChoicePicker",
            label,
            value,
            many: raw.variant === "multipleSelection",
            chips: raw.displayStyle === "chips",
            options,
            checks,
          }
    }

    default:
      return null
  }
}

const MARKDOWN_IMAGE = "!["

const childIds = (component: Component): readonly string[] =>
  "children" in component ? component.children : "child" in component ? [component.child] : []

const isTree = (components: ReadonlyMap<string, Component>): boolean => {
  const seen = new Set<string>()

  const visit = (id: string): boolean => {
    const component = components.get(id)

    if (component === undefined || seen.has(id)) return false

    seen.add(id)

    return childIds(component).every(visit)
  }

  return visit("root")
}

const SURFACE_MESSAGE_KEYS: ReadonlySet<string> = new Set(["version", "createSurface"])

export const surfaceOf = (messages: readonly Json[]): Surface | null => {
  const [message, ...rest] = messages

  if (rest.length > 0 || !isData(message) || !Object.keys(message).every((key) => SURFACE_MESSAGE_KEYS.has(key)))
    return null

  const surface = message.createSurface
  const model = isData(surface) ? (surface.dataModel ?? {}) : null
  const parts = isData(surface) && isList(surface.components) ? allParsed(surface.components.map(componentOf)) : null

  if (parts === null || !isData(model)) return null

  const data = copyData(model)

  const components = new Map(parts.map((component) => [component.id, component]))
  const drawable: Surface = { components, data }

  return components.size === parts.length && isTree(components) && layout(drawable, data) !== null ? drawable : null
}

const keysOf = (path: string): string[] =>
  path
    .split("/")
    .slice(1)
    .filter((key) => key !== "")
    .map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~"))

const emptyTable = (): Data => Object.create(null)

const tableOf = (value: Json): Json => (isList(value) ? value.map(tableOf) : isData(value) ? copyData(value) : value)

export const copyData = (data: Data): Data => {
  const table = emptyTable()

  for (const [key, each] of Object.entries(data)) table[key] = tableOf(each)

  return table
}

const ownAt = (at: Json, key: string): Json =>
  !(isData(at) || isList(at)) || !Object.hasOwn(at, key) ? null : ((isList(at) ? at[Number(key)] : at[key]) ?? null)

const valueAt = (data: Json, path: string): Json => keysOf(path).reduce<Json>(ownAt, data)

export const setAt = (data: Data, path: string, value: Json): void => {
  const keys = keysOf(path)
  const last = keys.pop()

  if (last === undefined) return

  const parent = keys.reduce<Data>((at, key) => {
    const next = ownAt(at, key)

    if (isData(next)) return next

    const made = emptyTable()

    at[key] = made

    return made
  }, data)

  parent[last] = value
}

const shown = (value: Json): string =>
  value === null
    ? ""
    : isList(value)
      ? value.map(shown).join(", ")
      : isData(value)
        ? JSON.stringify(value)
        : String(value)

const filled = (value: Json): boolean => value !== null && value !== "" && !(isList(value) && value.length === 0)

const resolve = (value: Dynamic, data: Data): Json => {
  switch (value.kind) {
    case "literal":
      return value.value
    case "path":
      return valueAt(data, value.path)
    case "list":
      return value.items.map((each) => resolve(each, data))
    case "call":
      return called(value.name, value.args, data)
  }
}

const called = (name: Fn, given: ReadonlyMap<string, Dynamic>, data: Data): Json => {
  const arg = (key: string): Json => {
    const each = given.get(key)

    return each === undefined ? null : resolve(each, data)
  }

  const values = arg("values")
  const all = isList(values) ? values : []

  switch (name) {
    case "formatString":
      return shown(arg("value")).replace(PATH_IN_TEXT, (_all, path: string) => shown(valueAt(data, path)))
    case "required":
      return filled(arg("value"))
    case "and":
      return all.every(Boolean)
    case "or":
      return all.some(Boolean)
    case "not":
      return !arg("value")
  }
}

const unmet = (checks: readonly Check[], data: Data): string | null =>
  checks.find((check) => !resolve(check.condition, data))?.message ?? null

const textOf = (value: Dynamic, data: Data): string => shown(resolve(value, data))

const pathOf = (value: Dynamic): string | null => (value.kind === "path" ? value.path : null)

const showsImage = (node: Drawn): boolean =>
  node.kind === "text"
    ? node.text.includes(MARKDOWN_IMAGE)
    : node.kind === "card"
      ? showsImage(node.child)
      : node.kind === "column" || node.kind === "row"
        ? node.children.some(showsImage)
        : false

export const layout = (surface: Surface, data: Data): Drawn | null => {
  const draw = (id: string): Drawn => {
    const c = surface.components.get(id)

    if (c === undefined) throw new Error(`the surface has no component ${id}`)

    switch (c.type) {
      case "Column":
      case "Row":
        return {
          kind: c.type === "Column" ? "column" : "row",
          grow: c.grow,
          align: c.align,
          justify: c.justify,
          children: c.children.map(draw),
        }

      case "Card":
        return { kind: "card", grow: c.grow, child: draw(c.child) }

      case "Divider":
        return { kind: "divider" }

      case "Text":
        return { kind: "text", id, grow: c.grow, caption: c.caption, text: textOf(c.text, data) }

      case "Button": {
        const child = surface.components.get(c.child)

        return {
          kind: "button",
          id,
          label: child?.type === "Text" ? textOf(child.text, data) : "",
          primary: c.primary,
          blocked: unmet(c.checks, data),
          reply: c.reply === null ? null : textOf(c.reply, data),
        }
      }

      case "TextField":
        return {
          kind: "field",
          id,
          grow: c.grow,
          label: textOf(c.label, data),
          long: c.long,
          value: textOf(c.value, data),
          placeholder: textOf(c.placeholder, data),
          path: pathOf(c.value),
          error: unmet(c.checks, data),
        }

      case "CheckBox":
        return {
          kind: "check",
          id,
          label: textOf(c.label, data),
          on: resolve(c.value, data) === true,
          path: pathOf(c.value),
          error: unmet(c.checks, data),
        }

      case "ChoicePicker": {
        const picked = [resolve(c.value, data)].flat().map(shown)

        return {
          kind: "choice",
          id,
          grow: c.grow,
          label: textOf(c.label, data),
          many: c.many,
          chips: c.chips,
          path: pathOf(c.value),
          options: c.options.map((option) => ({
            label: textOf(option.label, data),
            value: option.value,
            on: picked.includes(option.value),
          })),
          error: unmet(c.checks, data),
        }
      }
    }
  }

  const root = draw("root")

  return showsImage(root) ? null : root
}

export type AnswerButton = Extract<Drawn, { kind: "button" }>

export interface AnswerDock {
  readonly field: FieldNode | null
  readonly buttons: readonly AnswerButton[]
}

export interface FormParts {
  readonly words: readonly Drawn[]
  readonly controls: readonly Drawn[]
  readonly dock: AnswerDock | null
}

const buttonsOf = (node: Drawn): AnswerButton[] => {
  if (node.kind === "button") return [node]

  if (!("children" in node)) return []

  const groups = node.children.map(buttonsOf)

  return groups.length > 0 && groups.every((group) => group.length > 0) ? groups.flat() : []
}

const containsControl = (node: Drawn): boolean => {
  if (node.kind === "button" || node.kind === "field" || node.kind === "check" || node.kind === "choice") return true

  if (node.kind === "card") return containsControl(node.child)

  if (node.kind === "column" || node.kind === "row") return node.children.some(containsControl)

  return false
}

interface TakenDock {
  readonly kept: Drawn[]
  readonly captions: Drawn[]
  readonly dock: AnswerDock | null
}

const takeDock = (source: readonly Drawn[]): TakenDock => {
  const kept = [...source]
  const captions: Drawn[] = []
  const buttons: AnswerButton[] = []

  while (kept.length > 0) {
    const last = kept.at(-1)!

    if (last.kind === "text" && last.caption) captions.unshift(last)
    else {
      const group = buttonsOf(last)

      if (group.length === 0) break
      buttons.unshift(...group)
    }

    kept.pop()
  }

  if (buttons.length === 0) return { kept: [...source], captions: [], dock: null }

  const maybeField = kept.at(-1)
  const field = maybeField?.kind === "field" ? maybeField : null

  if (field !== null) kept.pop()

  if (kept.at(-1)?.kind === "divider") kept.pop()

  return { kept, captions, dock: { field, buttons } }
}

type StackNode = Extract<Drawn, { readonly kind: "column" | "row" }>

interface UnwrappedColumn {
  readonly card: boolean
  readonly root: StackNode | null
}

const unwrapColumn = (tree: Drawn): UnwrappedColumn => {
  if (tree.kind === "card") {
    const inner = unwrapColumn(tree.child)

    return { card: true, root: inner.root }
  }

  return tree.kind === "column" ? { card: false, root: tree } : { card: false, root: null }
}

const dockToDrawn = (dock: AnswerDock): Drawn => {
  const row: Drawn = { kind: "row", grow: false, align: "center", justify: "end", children: dock.buttons }

  return {
    kind: "column",
    grow: false,
    align: null,
    justify: null,
    children: dock.field !== null ? [{ ...dock.field, grow: false }, row] : [row],
  }
}

interface AnswerParts {
  readonly body: Drawn
  readonly dock: Drawn | null
}

export const splitAnswer = (tree: Drawn): AnswerParts => {
  if (tree.kind === "card") {
    const { body, dock } = splitAnswer(tree.child)

    return { body: { ...tree, child: body }, dock }
  }

  if (tree.kind !== "column") return { body: tree, dock: null }

  const { kept, captions, dock } = takeDock(tree.children)

  if (dock === null) return { body: tree, dock: null }

  return {
    body: { ...tree, children: [...kept, ...captions] },
    dock: dockToDrawn(dock),
  }
}

export const formParts = (tree: Drawn): FormParts => {
  const { card, root } = unwrapColumn(tree)

  if (root === null) {
    return containsControl(tree)
      ? { words: [], controls: [tree], dock: null }
      : { words: [tree], controls: [], dock: null }
  }

  const { kept, captions, dock } = takeDock(root.children)

  if (!card) {
    const firstControl = kept.findIndex(containsControl)

    if (firstControl < 0) return { words: [...kept, ...captions], controls: [], dock }

    return {
      words: [...kept.slice(0, firstControl), ...captions],
      controls: kept.slice(firstControl),
      dock,
    }
  }

  const rewrap = (node: Drawn): Drawn =>
    node.kind === "card" ? { ...node, child: rewrap(node.child) } : { ...root, children: kept }

  const wrapped = rewrap(tree)

  return containsControl(wrapped)
    ? { words: captions, controls: [wrapped], dock }
    : { words: [wrapped, ...captions], controls: [], dock }
}

export const rawTextsOf = (node: Drawn | null): string[] => {
  if (node === null) return []

  if (node.kind === "text") return [node.text]

  if (node.kind === "card") return rawTextsOf(node.child)

  if (node.kind === "column" || node.kind === "row") return node.children.flatMap(rawTextsOf)

  if (node.kind === "field") return [node.label, node.placeholder].filter((text) => text !== "")

  if (node.kind === "check") return node.label === "" ? [] : [node.label]

  if (node.kind === "choice") return [node.label, ...node.options.map((opt) => opt.label)].filter((text) => text !== "")

  return []
}

export const hasForm = (state: "loading" | "summary" | "failed" | "drawn" | null, tree: Drawn | null): boolean =>
  state === "loading" || tree !== null

export const fieldsOf = (node: Drawn | null): FieldNode[] =>
  node === null
    ? []
    : node.kind === "field"
      ? [node]
      : node.kind === "card"
        ? fieldsOf(node.child)
        : node.kind === "column" || node.kind === "row"
          ? node.children.flatMap(fieldsOf)
          : []

export const chosen = (choice: Extract<Drawn, { kind: "choice" }>, value: string): string[] => {
  const on = choice.options.filter((option) => option.on).map((option) => option.value)

  return !choice.many ? [value] : on.includes(value) ? on.filter((each) => each !== value) : [...on, value]
}
