import { resolved, target, tokens, type Token, type Tokens } from "./design.ts"
import { color, declarations, rem, round, textSizes, toHex, type Scope } from "./tokens.ts"

export type Read = (file: string) => string

export interface Difference {
  readonly token: Token
  readonly was: string
  readonly now: string
}

export interface Comparison {
  readonly changed: readonly Difference[]
  readonly differing: readonly Difference[]
  readonly added: readonly string[]
  readonly removed: readonly string[]
}

type Place = readonly [component: string, after: RegExp, utility: string, border?: number]

const UI = "packages/ui/src"
const BORDER = 2

const PLACES = {
  "button.height": ["button", /size: \{/, "h-"],
  "button.rounded": ["button", /buttonVariants = /, "rounded-"],
  "button.padding": ["button", /size: \{/, "px-"],
  "button.icon": ["button", /buttonVariants = /, "[&_svg:not([class*='size-'])]:size-"],
  "button.typography": ["button", /buttonVariants = /, "text-"],
  "button.shadow": ["button", /^ +outline:/m, "shadow-"],
  "button.disabled": ["button", /buttonVariants = /, "disabled:opacity-"],
  "button-xs.height": ["button", /^ +xs:/m, "h-"],
  "button-xs.rounded": ["button", /^ +xs:/m, "rounded-"],
  "button-xs.padding": ["button", /^ +xs:/m, "px-"],
  "button-xs.icon": ["button", /^ +xs:/m, "[&_svg:not([class*='size-'])]:size-"],
  "button-xs.typography": ["button", /^ +xs:/m, "text-"],
  "button-sm.height": ["button", /^ +sm:/m, "h-"],
  "button-sm.padding": ["button", /^ +sm:/m, "px-"],
  "button-icon-xs.size": ["button", /"icon-xs":/, "size-"],
  "button-icon-xs.rounded": ["button", /"icon-xs":/, "rounded-"],
  "button-icon-xs.icon": ["button", /"icon-xs":/, "not-in-data-[slot=input-group]:[&_svg:not([class*='size-'])]:size-"],
  "button-icon-sm.size": ["button", /"icon-sm":/, "size-"],
  "button-icon.size": ["button", /^ +icon:/m, "size-"],
  "segmented-control.rounded": ["segmented-control", /function SegmentedControl\(/, "rounded-"],
  "segmented-control.padding": ["segmented-control", /function SegmentedControl\(/, "p-"],
  "segmented-control-item.height": ["segmented-control", /^ +sm:/m, "h-"],
  "segmented-control-item.padding": ["segmented-control", /^ +sm:/m, "px-"],
  "segmented-control-item.rounded": ["segmented-control", /function SegmentedControlItem\(/, "rounded-"],
  "segmented-control-item.typography": ["segmented-control", /function SegmentedControlItem\(/, "text-"],
  "segmented-control-form-item.height": ["segmented-control", /^ +default:/m, "h-"],
  "segmented-control-form-item.padding": ["segmented-control", /^ +default:/m, "px-"],
  "sidebar-menu-button.height": ["sidebar", /size: \{/, "h-"],
  "sidebar-menu-button.rounded": ["sidebar", /sidebarMenuButtonVariants = /, "rounded-"],
  "sidebar-menu-button.padding": ["sidebar", /sidebarMenuButtonVariants = /, "p-"],
  "sidebar-menu-button.typography": ["sidebar", /size: \{/, "text-"],
  "sidebar-menu-sub-button.height": ["sidebar", /function SidebarMenuSubButton\(/, "h-"],
  "sidebar-menu-sub-button.rounded": ["sidebar", /function SidebarMenuSubButton\(/, "rounded-"],
  "sidebar-menu-sub-button.padding": ["sidebar", /function SidebarMenuSubButton\(/, "px-"],
  "menu-popup.rounded": ["menu", /function MenuPopup\(/, "rounded-"],
  "menu-popup.padding": ["menu", /function MenuPopup\(/, "p-"],
  "menu-popup.shadow": ["menu", /function MenuPopup\(/, "shadow-"],
  "menu-item.height": ["menu", /function MenuItem\(/, "min-h-"],
  "menu-item.rounded": ["menu", /function MenuItem\(/, "rounded-"],
  "menu-item.padding": ["menu", /function MenuItem\(/, "px-"],
  "menu-item.typography": ["menu", /function MenuItem\(/, "text-"],
  "dialog-backdrop.scrim": ["dialog", /function DialogBackdrop\(/, "bg-black/"],
  "dialog-popup.width": ["dialog", /function DialogPopup\(/, "max-w-"],
  "dialog-popup.rounded": ["dialog", /function DialogPopup\(/, "rounded-"],
  "dialog-popup.padding": ["dialog", /function DialogHeader\(/, "p-"],
  "dialog-popup.title": ["dialog", /function DialogTitle\(/, "text-"],
  "dialog-footer.fill": ["dialog", /function DialogFooter\(/, "bg-muted/"],
  "dialog-footer.paddingX": ["dialog", /function DialogFooter\(/, "px-"],
  "dialog-footer.paddingY": ["dialog", /function DialogFooter\(/, "py-"],
  "dialog-footer.gap": ["dialog", /function DialogFooter\(/, "gap-"],
  "command-popup.width": ["command", /function CommandDialogPopup\(/, "max-w-"],
  "command-popup.rounded": ["command", /function CommandDialogPopup\(/, "rounded-"],
  "input.height": ["input", /function Input\(/, "h-", BORDER],
  "input.rounded": ["input", /function Input\(/, "rounded-"],
  "input.padding": ["input", /function Input\(/, "px-"],
  "input.typography": ["input", /function Input\(/, "text-"],
  "composer.rounded": ["composer", /function ComposerFrame\(/, "[--composer-radius:var(--radius-"],
  "composer.padding": ["composer", /function ComposerFrame\(/, "[--composer-padding:"],
  "checkbox.size": ["checkbox", /function Checkbox\(/, "size-"],
  "checkbox.rounded": ["checkbox", /function Checkbox\(/, "rounded-"],
  "radio.size": ["radio-group", /function Radio\(/, "size-"],
  "switch.thumb": ["switch", /function Switch\(/, "[--thumb-size:"],
  "switch.padding": ["switch", /function Switch\(/, "p-"],
  "card.rounded": ["card", /function Card\(/, "rounded-"],
  "card.padding": ["card", /function CardPanel\(/, "p-"],
  "alert.rounded": ["alert", /alertVariants = /, "rounded-"],
  "alert.paddingX": ["alert", /alertVariants = /, "px-"],
  "alert.paddingY": ["alert", /alertVariants = /, "py-"],
  "alert.border": ["alert", /^ +error:/m, "border-destructive/"],
  "alert.fill": ["alert", /^ +error:/m, "bg-destructive/"],
  "alert.default-dark": ["alert", /^ +default:/m, "dark:bg-input/"],
  "badge.height": ["badge", /size: \{/, "h-"],
  "badge.rounded": ["badge", /badgeVariants = /, "rounded-"],
  "badge.padding": ["badge", /size: \{/, "px-"],
  "badge.icon": ["badge", /badgeVariants = /, "[&_svg:not([class*='size-'])]:size-"],
  "badge.typography": ["badge", /size: \{/, "text-"],
  "badge.tint-light": ["badge", /^ +info:/m, "bg-info/"],
  "badge.tint-dark": ["badge", /^ +info:/m, "dark:bg-info/"],
  "kbd.height": ["kbd", /function Kbd\(/, "h-"],
  "kbd.rounded": ["kbd", /function Kbd\(/, "rounded-"],
  "kbd.padding": ["kbd", /function Kbd\(/, "px-"],
  "kbd.typography": ["kbd", /function Kbd\(/, "text-"],
  "toast.width": ["toast", /<Toast\.Viewport/, "max-w-"],
  "toast.rounded": ["toast", /<Toast\.Root/, "rounded-"],
  "toast.padding": ["toast", /<Toast\.Content/, "py-"],
  "tooltip.rounded": ["tooltip", /function TooltipPopup\(/, "rounded-"],
  "tooltip.padding": ["tooltip", /function TooltipPopup\(/, "[--viewport-inline-padding:"],
  "tooltip.typography": ["tooltip", /function TooltipPopup\(/, "text-"],
  "tooltip.shadow": ["tooltip", /function TooltipPopup\(/, "shadow-"],
} satisfies Readonly<Record<string, Place>>

const px = (n: number) => `${round(n)}px`

const themeValues = (styles: string, theme: Scope) => {
  const inline = declarations(styles, "@theme inline")
  const base = rem(declarations(styles, ":root")["--radius"] ?? "")

  const radius = (value: string) => {
    if (value.endsWith("rem")) return rem(value)

    if (value === "var(--radius)") return base

    const [, sign, by] = /^calc\(var\(--radius\) ([-+*]) ([\d.]+)(?:px)?\)$/.exec(value) ?? []

    if (sign === undefined) throw new Error(`cannot resolve radius ${value}`)

    return sign === "*" ? base * Number(by) : base + Number(`${sign}${by}`)
  }

  const scale = (from: Scope, group: string, value: (text: string) => string) =>
    Object.entries(from)
      .filter(([name]) => new RegExp(`^--${group}-\\w+$`).test(name))
      .map(([name, text]) => [name.slice(2), value(text)] as const)

  return new Map([
    ...scale({ ...theme, ...inline }, "radius", (value) => px(radius(value))),
    ...scale(theme, "container", (value) => px(rem(value))),
    ...scale(theme, "shadow", (value) => value),
    ...Object.entries(textSizes(theme)).map(
      ([name, { size, lineHeight }]) => [`text-${name}`, `${px(size)}/${px(lineHeight)}`] as const,
    ),
  ])
}

const SCALES = new Map([
  ["rounded-", "radius"],
  ["[--composer-radius:var(--radius-", "radius"],
  ["text-", "text"],
  ["max-w-", "container"],
])

const shadow = (values: ReadonlyMap<string, string>, name: string) => {
  const [, step, strength = ""] = /^(\w+)\/([\d.]+)$/.exec(name) ?? []
  const alpha = Math.round((Number(strength) / 100) * 255)
  const black = `#000000${alpha.toString(16).padStart(2, "0")}`

  return values
    .get(`shadow-${step}`)
    ?.replace(/rgb\([^)]*\)/g, black)
    .replace(/(\dpx) 0 #/g, "$1 #")
}

const measure = (utility: string, raw: string, spacing: number, values: ReadonlyMap<string, string>) => {
  if (utility.endsWith("/") || utility.endsWith("opacity-")) return String(round(Number(raw) / 100))

  if (utility === "shadow-") return shadow(values, raw)

  if (raw === "px") return "1px"

  const steps = /^([\d.]+)$/.exec(raw)?.[1] ?? /--spacing\(([\d.]+)\)/.exec(raw)?.[1]

  if (steps !== undefined) return px(Number(steps) * spacing)

  const length = /^\[([\d.]+rem)\]$/.exec(raw)?.[1]

  if (length !== undefined) return px(rem(length))

  return values.get(`${SCALES.get(utility)}-${raw.replace(/\)*\]$/, "")}`)
}

const DECLARATION = /\n(?:export )?(?:function|const) /

const partValue = (
  source: string,
  [, after, utility, border = 0]: Place,
  spacing: number,
  values: ReadonlyMap<string, string>,
) => {
  const start = after.exec(source)

  if (!start) return undefined

  const part = source.slice(start.index + start[0].length).split(DECLARATION)[0] ?? ""

  for (const [, classes = ""] of part.matchAll(/"([^"]*)"/g)) {
    const all = classes.split(/\s+/)

    for (const prefix of [`sm:${utility}`, utility]) {
      const found = all
        .filter((name) => name.startsWith(prefix))
        .map((name) => measure(utility, name.slice(prefix.length), spacing, values))
        .find((value) => value !== undefined)

      if (found !== undefined) return border === 0 ? found : px(Number.parseFloat(found) + border)
    }
  }

  return undefined
}

export const cossValues = (read: Read, tailwind: string): ReadonlyMap<string, string> => {
  const styles = read(`${UI}/styles/globals.css`)
  const theme = declarations(tailwind, "@theme default")
  const root = { ...theme, ...declarations(styles, ":root") }
  const scopes = { light: root, dark: { ...root, ...declarations(styles, ".dark") } }
  const names = Object.keys(declarations(styles, ":root")).filter((name) => name !== "--radius")
  const values = themeValues(styles, theme)
  const spacing = rem(theme["--spacing"] ?? "")

  const colors = Object.entries(scopes).flatMap(([mode, scope]) =>
    names.map(
      (name) =>
        [`${mode}.${name.slice(2)}`, toHex(color(scope[name] ?? "", scope)).replace(/^(#.{6})ff$/, "$1")] as const,
    ),
  )

  const components = new Set(Object.values(PLACES).map(([component]) => component))
  const sources = new Map([...components].map((name) => [name, read(`${UI}/components/${name}.tsx`)]))

  const parts = Object.entries(PLACES).flatMap(([name, place]) => {
    const value = partValue(sources.get(place[0]) ?? "", place, spacing, values)

    return value === undefined ? [] : [[name, value] as const]
  })

  return new Map([
    ...colors,
    ...[...values].filter(([name]) => !name.startsWith("shadow-")),
    ["spacing", px(spacing)],
    ...parts,
  ])
}

const counterpart = ({ path, counterpart: name }: Token) => (path[0] === "colors" ? `${path[1]}.${name}` : name)

const valueOf = (values: ReadonlyMap<string, string>, name: string) => {
  const step = /^spacing-([\d.]+)$/.exec(name)?.[1]

  return step === undefined ? values.get(name) : px(Number(step) * Number.parseFloat(values.get("spacing") ?? ""))
}

const names = (values: ReadonlyMap<string, string>) =>
  new Set([...values.keys()].map((name) => name.replace(/^(light|dark)\./, "")))

export const compare = (
  design: string,
  was: ReadonlyMap<string, string>,
  now: ReadonlyMap<string, string>,
): Comparison => {
  const all = tokens(design)

  const differences = [...all.values()].flatMap((token) => {
    const name = counterpart(token)

    if (token.stance === "ours" || name === undefined) return []

    const before = valueOf(was, name)

    if (before === undefined) throw new Error(`${token.name} is compared with ${name}, which coss ui does not have`)

    return [{ token, was: before, now: valueOf(now, name) ?? before }]
  })

  const [old, present] = [names(was), names(now)]

  const next = new Map(
    differences.flatMap(({ token, now: value }) => (token.stance === "follows" ? [[token.name, value] as const] : [])),
  )

  return {
    changed: differences.flatMap(({ token, now: value }) => {
      const pointed = target(all, token)
      const ours = pointed ? (next.get(pointed.name) ?? pointed.text) : token.text

      return token.stance === "follows" && ours !== value ? [{ token, was: resolved(all, token), now: value }] : []
    }),
    differing: differences.filter(
      ({ token, was: before, now: value }) => token.stance === "differs" && before !== value,
    ),
    added: [...present].filter((name) => !old.has(name)),
    removed: [...old].filter((name) => !present.has(name)),
  }
}

const written = (all: Tokens, next: ReadonlyMap<string, string>, token: Token, value: string) => {
  if (token.path[0] === "typography") {
    const [size, line] = value.split("/")
    const fields = { ...token.fields, fontSize: size, lineHeight: line }

    return `{ ${Object.entries(fields)
      .map(([name, text]) => `${name}: ${text}`)
      .join(", ")} }`
  }

  const pointed = target(all, token)
  const group = pointed?.path.slice(0, -1).join(".")

  const other = [...all.values()].find(
    (one) =>
      one.path.slice(0, -1).join(".") === group &&
      (next.get(one.name) ?? one.text) === value &&
      one.fields.fontWeight === pointed?.fields.fontWeight,
  )

  if (other) return `"{${other.name}}"`

  if (value.includes("/")) throw new Error(`${token.name} needs a text style of ${value}, which is not there yet`)

  return /^[\d.]+(px)?$/.test(value) ? value : `"${value}"`
}

export const takeOver = (design: string, { changed }: Comparison, revision: string) => {
  const all = tokens(design)
  const next = new Map(changed.map(({ token, now }) => [token.name, now]))

  return [...changed]
    .sort((a, b) => b.token.range[0] - a.token.range[0])
    .reduce(
      (text, { token, now }) =>
        text.slice(0, token.range[0]) + written(all, next, token, now) + text.slice(token.range[1]),
      design,
    )
    .replace(/^coss: .+$/m, `coss: ${revision}`)
}
