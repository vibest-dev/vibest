import { FUNCTIONS } from "@vibest/a2ui/components"
import { Option, Schema } from "effect"

export type Json = Schema.Json

type Data = { [key: string]: Json }

const Path = Schema.Struct({ "@path": Schema.String })

interface Call {
  readonly "@call": (typeof FUNCTIONS)[number]
  readonly args: { readonly [name: string]: Dynamic }
}

type Dynamic = string | number | boolean | null | typeof Path.Type | Call | readonly Dynamic[]

const CallSchema = Schema.Struct({
  "@call": Schema.Literals(FUNCTIONS),
  args: Schema.Record(
    Schema.String,
    Schema.suspend((): Schema.Codec<Dynamic> => Dynamic),
  ),
})

const DynamicList = Schema.Array(Schema.suspend((): Schema.Codec<Dynamic> => Dynamic))

const Dynamic = Schema.Union([Schema.String, Schema.Number, Schema.Boolean, Schema.Null, Path, CallSchema, DynamicList])

const Laid = {
  id: Schema.String,
  weight: Schema.optionalKey(Schema.Number),
}

const Group = {
  ...Laid,
  children: Schema.Array(Schema.String),
  align: Schema.optionalKey(Schema.String),
  justify: Schema.optionalKey(Schema.String),
}

const Reply = Schema.Struct({
  event: Schema.Struct({ name: Schema.Literal("reply"), userMessage: Dynamic }),
})

const Check = Schema.Struct({ condition: Dynamic, message: Schema.String })

const Component = Schema.Union([
  Schema.Struct({ ...Group, component: Schema.Literal("Column") }),
  Schema.Struct({ ...Group, component: Schema.Literal("Row") }),
  Schema.Struct({ ...Laid, component: Schema.Literal("Card"), child: Schema.String }),
  Schema.Struct({ ...Laid, component: Schema.Literal("Divider") }),
  Schema.Struct({
    ...Laid,
    component: Schema.Literal("Text"),
    text: Dynamic,
    variant: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    ...Laid,
    component: Schema.Literal("Button"),
    child: Schema.String,
    variant: Schema.optionalKey(Schema.String),
    action: Schema.optionalKey(Reply),
    "@checks": Schema.optionalKey(Schema.Array(Check)),
  }),
  Schema.Struct({
    ...Laid,
    component: Schema.Literal("TextField"),
    label: Schema.optionalKey(Dynamic),
    value: Schema.optionalKey(Dynamic),
    placeholder: Schema.optionalKey(Dynamic),
    variant: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ ...Laid, component: Schema.Literal("CheckBox"), label: Schema.optionalKey(Dynamic), value: Dynamic }),
  Schema.Struct({
    ...Laid,
    component: Schema.Literal("ChoicePicker"),
    label: Schema.optionalKey(Dynamic),
    options: Schema.Array(Schema.Struct({ label: Dynamic, value: Schema.String })),
    value: Dynamic,
    variant: Schema.optionalKey(Schema.String),
    displayStyle: Schema.optionalKey(Schema.String),
  }),
])

type Component = typeof Component.Type

const Messages = Schema.Tuple([
  Schema.Struct({
    createSurface: Schema.Struct({
      components: Schema.Array(Component),
      dataModel: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    }),
  }),
])

const decodeMessages = Schema.decodeUnknownOption(Messages)
const isPath = Schema.is(Path)
const isCall = Schema.is(CallSchema)
const isDynamicList = Schema.is(DynamicList)
const isText = Schema.is(Schema.String)
const isData = Schema.is(Schema.Record(Schema.String, Schema.Json))
const isList = Schema.is(Schema.Array(Schema.Json))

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
    }
  | {
      readonly kind: "check"
      readonly id: string
      readonly label: string
      readonly on: boolean
      readonly path: string | null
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
    }

export type FieldNode = Extract<Drawn, { kind: "field" }>

const MARKDOWN_IMAGE = "!["

const dataTexts = (value: Json): string[] =>
  isText(value)
    ? [value]
    : isList(value)
      ? value.flatMap(dataTexts)
      : isData(value)
        ? Object.values(value).flatMap(dataTexts)
        : []

const shownTexts = (value: Dynamic): string[] =>
  isText(value)
    ? [value]
    : isCall(value)
      ? Object.values(value.args).flatMap(shownTexts)
      : isDynamicList(value)
        ? value.flatMap(shownTexts)
        : []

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

const textOfComponent = (component: Component): string[] =>
  component.component === "Text" ? shownTexts(component.text) : []

export const surfaceOf = (messages: readonly Json[]): Surface | null =>
  Option.match(decodeMessages(messages), {
    onNone: (): Surface | null => null,
    onSome: ([{ createSurface }]): Surface | null => {
      const components = new Map(createSurface.components.map((component) => [component.id, component]))
      const data = createSurface.dataModel ?? {}

      const showsImage = [...createSurface.components.flatMap(textOfComponent), ...dataTexts(data)].some((text) =>
        text.includes(MARKDOWN_IMAGE),
      )

      const drawable = components.size === createSurface.components.length && !showsImage && isTree(components)

      return drawable ? { components, data } : null
    },
  })

const keysOf = (path: string): string[] =>
  path
    .split("/")
    .slice(1)
    .filter((key) => key !== "")
    .map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~"))

const valueAt = (data: Json, path: string): Json =>
  keysOf(path).reduce<Json>(
    (at, key) => (isData(at) ? (at[key] ?? null) : isList(at) ? (at[Number(key)] ?? null) : null),
    data,
  )

export const setAt = (data: Data, path: string, value: Json): void => {
  const keys = keysOf(path)
  const last = keys.pop()

  if (last === undefined) return

  const parent = keys.reduce<Data>((at, key) => {
    const next = at[key]

    if (isData(next)) return next

    const made: Data = {}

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

const PATH_IN_TEXT = /\$\{(\/[^}]*)\}/g

const resolve = (value: Dynamic | undefined, data: Data): Json => {
  if (value === undefined) return null

  if (isPath(value)) return valueAt(data, value["@path"])

  if (isCall(value)) return called(value, data)

  if (isDynamicList(value)) return value.map((each) => resolve(each, data))

  return value
}

const called = (value: Call, data: Data): Json => {
  const args: Data = Object.fromEntries(Object.entries(value.args).map(([name, arg]) => [name, resolve(arg, data)]))
  const values = isList(args.values) ? args.values : []

  switch (value["@call"]) {
    case "formatString":
      return shown(args.value).replace(PATH_IN_TEXT, (_all, path: string) => shown(valueAt(data, path)))
    case "required":
      return filled(args.value)
    case "and":
      return values.every(Boolean)
    case "or":
      return values.some(Boolean)
    case "not":
      return !args.value
  }
}

const textOf = (value: Dynamic | undefined, data: Data): string => shown(resolve(value, data))

const pathOf = (value: Dynamic | undefined): string | null => (isPath(value) ? value["@path"] : null)

export const layout = (surface: Surface, data: Data): Drawn => {
  const draw = (id: string): Drawn => {
    const c = surface.components.get(id)
    const grow = c.weight !== undefined

    switch (c.component) {
      case "Column":
      case "Row":
        return {
          kind: c.component === "Column" ? "column" : "row",
          grow,
          align: c.align ?? null,
          justify: c.justify ?? null,
          children: c.children.map(draw),
        }

      case "Card":
        return { kind: "card", grow, child: draw(c.child) }

      case "Divider":
        return { kind: "divider" }

      case "Text":
        return { kind: "text", id, grow, caption: c.variant === "caption", text: textOf(c.text, data) }

      case "Button": {
        const child = surface.components.get(c.child)
        const failed = (c["@checks"] ?? []).find((check) => !resolve(check.condition, data))

        return {
          kind: "button",
          id,
          label: child.component === "Text" ? textOf(child.text, data) : "",
          primary: c.variant === "primary",
          blocked: failed?.message ?? null,
          reply: c.action === undefined ? null : textOf(c.action.event.userMessage, data),
        }
      }

      case "TextField":
        return {
          kind: "field",
          id,
          grow,
          label: textOf(c.label, data),
          long: c.variant === "longText",
          value: textOf(c.value, data),
          placeholder: textOf(c.placeholder, data),
          path: pathOf(c.value),
        }

      case "CheckBox":
        return {
          kind: "check",
          id,
          label: textOf(c.label, data),
          on: resolve(c.value, data) === true,
          path: pathOf(c.value),
        }

      case "ChoicePicker": {
        const picked = [resolve(c.value, data)].flat().map(shown)

        return {
          kind: "choice",
          id,
          grow,
          label: textOf(c.label, data),
          many: c.variant === "multipleSelection",
          chips: c.displayStyle === "chips",
          path: pathOf(c.value),
          options: c.options.map((option) => ({
            label: textOf(option.label, data),
            value: option.value,
            on: picked.includes(option.value),
          })),
        }
      }
    }
  }

  return draw("root")
}

export const fieldsOf = (node: Drawn): FieldNode[] =>
  node.kind === "field"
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
