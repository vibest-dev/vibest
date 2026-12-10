import { h_flex, Input, InputState, TextView, Textarea, TextareaState, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, image } from "gpui-kit"

import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS, RADIUS_SMALL, ROW_HEIGHT } from "../../shared/tokens.ts"
import type { Engine, EngineHost, Mounted } from "./engine.ts"
import compiled from "./samples.json"

type Box = ReturnType<typeof div>

type Json = any

type Component = Json

export interface Surface {
  readonly components: ReadonlyMap<string, Component>
  readonly data: Json
}

const MARK = 16
const GAP = 8
const INSET = 12
const LINE = 16
const IMAGE_HEIGHT = 160
const LONG_TEXT_ROWS = 5

const keys = (path: string): string[] =>
  path
    .split("/")
    .slice(1)
    .filter((key) => key !== "")
    .map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~"))

const get = (data: Json, path: string): Json => keys(path).reduce((at, key) => at?.[key], data)

const set = (data: Json, path: string, value: Json): void => {
  const all = keys(path)
  const last = all.pop()

  if (last === undefined) return

  let at = data

  for (const key of all) at = at[key] ??= {}

  at[last] = value
}

const isObject = (value: Json): boolean => Object(value) === value

const shown = (value: Json): string => {
  if (value === null || value === undefined) return ""

  if (Array.isArray(value)) return value.map(shown).join(", ")

  return isObject(value) ? JSON.stringify(value) : String(value)
}

const filled = (value: Json): boolean =>
  value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && value.length === 0)

const resolve = (value: Json, data: Json): Json => {
  if (Array.isArray(value)) return value.map((each) => resolve(each, data))

  if (!isObject(value)) return value

  if (value["@path"] !== undefined) return get(data, value["@path"])

  const args = Object.fromEntries(Object.entries(value.args ?? value).map(([name, arg]) => [name, resolve(arg, data)]))

  switch (value["@call"]) {
    case undefined:
      return args
    case "formatString":
      return shown(args.value).replace(/\$\{(\/[^}]*)\}/g, (_all, path: string) => shown(get(data, path)))
    case "required":
      return filled(args.value)
    case "and":
      return (args.values ?? []).every(Boolean)
    case "or":
      return (args.values ?? []).some(Boolean)
    case "not":
      return !args.value
    default:
      return null
  }
}

const failing = (component: Component, data: Json): string | null => {
  const failed = (component["@checks"] ?? []).find((check: Json) => !resolve(check.condition, data))

  return failed ? String(failed.message ?? "") : null
}

export const pressable = (el: Box, onPress: (cx: Context) => void): Box =>
  el
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      onPress(cx)
    })

export const pill = (
  t: Theme,
  id: string,
  label: string,
  tone: "primary" | "plain" | "on" | "off",
  onPress: (cx: Context) => void,
) => {
  const looks: Record<typeof tone, { border: Color; bg: Color; ink: Color }> = {
    primary: { border: t.accent, bg: t.accent, ink: t.accent_foreground },
    on: { border: t.accent, bg: `${t.accent}26`, ink: t.foreground },
    plain: { border: t.border, bg: t.background, ink: t.foreground },
    off: { border: t.border, bg: t.background, ink: t.dim },
  }

  const look = looks[tone]

  const el = h_flex()
    .id(id)
    .h(ROW_HEIGHT)
    .px(CONTROL_INSET_X)
    .items_center()
    .justify_center()
    .flex_none()
    .rounded(RADIUS)
    .border(1)
    .border_color(look.border)
    .bg(look.bg)
    .text_size(SMALL())
    .text_color(look.ink)
    .when(tone === "plain", (it) => it.hover((s) => s.bg(t.selected)))
    .child(label)

  return tone === "off" ? el : pressable(el, onPress)
}

const mark = (t: Theme, round: boolean, on: boolean): Box =>
  h_flex()
    .size(MARK)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(round ? MARK / 2 : RADIUS_SMALL)
    .border(1)
    .border_color(on ? t.accent : t.input)
    .bg(on ? t.accent : t.background)
    .text_size(SMALL())
    .text_color(t.accent_foreground)
    .child(on ? (round ? "•" : "✓") : "")

const mount = (key: string, surface: Surface, host: EngineHost): Mounted => {
  const data: Json = JSON.parse(JSON.stringify(surface.data ?? {}))
  const inputs = new Map<string, InputState>()
  const areas = new Map<string, TextareaState>()

  for (const component of surface.components.values()) {
    if (component.component !== "TextField") continue

    const path: string | undefined = component.value?.["@path"]

    const options = {
      value: shown(resolve(component.value, data)),
      placeholder: shown(resolve(component.placeholder, data)),
    }

    const follow = (field: InputState | TextareaState): void => {
      field.on("change", (_e, cx) => {
        if (path !== undefined) set(data, path, field.value())

        cx.notify()
      })
    }

    if (component.variant === "longText") {
      const area = TextareaState.new(options)

      areas.set(component.id, area)
      follow(area)
    } else {
      const input = InputState.new(options)

      inputs.set(component.id, input)
      follow(input)
    }
  }

  const put = (binding: Json, value: Json, cx: Context): void => {
    if (binding?.["@path"] !== undefined) set(data, binding["@path"], value)

    cx.notify()
  }

  const fire = (action: Json, cx: Context): void => {
    const event = action?.event

    if (!event) return

    host.reply(
      event.userMessage === undefined
        ? [event.name, event.context ? JSON.stringify(resolve(event.context, data)) : ""].join(" ").trim()
        : shown(resolve(event.userMessage, data)),
      cx,
    )
  }

  const render = (t: Theme): Element => {
    const node = (id: string): Element => {
      const c = surface.components.get(id)
      const at = `${key}-${id}`
      const grown = (el: Box): Box => el.when(c?.weight !== undefined, (it) => it.flex_1().min_w(0))
      const kids = (): Element[] => (Array.isArray(c?.children) ? c.children.map(node) : [])

      const laid = (el: Box): Box =>
        grown(el)
          .gap(GAP)
          .when(c.align === "start", (it) => it.items_start())
          .when(c.align === "center", (it) => it.items_center())
          .when(c.align === "end", (it) => it.items_end())
          .when(c.justify === "center", (it) => it.justify_center())
          .when(c.justify === "end", (it) => it.justify_end())
          .when(c.justify === "spaceBetween", (it) => it.justify_between())
          .children(kids())

      const small = (text: string): Box => div().text_size(SMALL()).text_color(t.muted).child(text)

      switch (c?.component) {
        case "Column":
          return laid(v_flex())

        case "Row":
          return laid(h_flex().flex_wrap())

        case "Card":
          return grown(v_flex())
            .p(INSET)
            .rounded(RADIUS)
            .border(1)
            .border_color(t.border)
            .bg(t.background)
            .child(node(c.child))

        case "Divider":
          return div().h(1).flex_none().bg(t.border)

        case "Text": {
          const text = shown(resolve(c.text, data))

          return c.variant === "caption"
            ? grown(small(text))
            : grown(div())
                .text_size(TEXT())
                .text_color(t.foreground)
                .child(TextView.markdown(at, text).selectable(true))
        }

        case "Image":
          return div()
            .h(IMAGE_HEIGHT)
            .child(image(shown(resolve(c.url, data))).h_full())

        case "Button": {
          const child = surface.components.get(c.child)
          const label = child?.component === "Text" ? shown(resolve(child.text, data)) : c.child
          const failed = failing(c, data)
          const tone = failed !== null ? "off" : c.variant === "primary" ? "primary" : "plain"

          return h_flex()
            .gap(INLINE_GAP)
            .items_center()
            .child(pill(t, at, label, tone, (cx) => fire(c.action, cx)))
            .when(failed !== null && failed !== "", (it) => it.child(small(failed ?? "")))
        }

        case "CheckBox": {
          const on = resolve(c.value, data) === true

          return pressable(h_flex().id(at).gap(GAP).items_center(), (cx) => put(c.value, !on, cx))
            .child(mark(t, false, on))
            .child(
              div()
                .text_size(TEXT())
                .child(shown(resolve(c.label, data))),
            )
        }

        case "ChoicePicker": {
          const picked: Json[] = [resolve(c.value, data) ?? []].flat()
          const many = c.variant === "multipleSelection"
          const options: Json[] = c.options ?? []

          const pick = (value: string, cx: Context): void =>
            put(
              c.value,
              many ? (picked.includes(value) ? picked.filter((each) => each !== value) : [...picked, value]) : [value],
              cx,
            )

          const option = (each: Json, i: number): Element => {
            const on = picked.includes(each.value)
            const label = shown(resolve(each.label, data))

            return c.displayStyle === "chips"
              ? pill(t, `${at}-${i}`, label, on ? "on" : "plain", (cx) => pick(each.value, cx))
              : pressable(h_flex().id(`${at}-${i}`).gap(GAP).items_center(), (cx) => pick(each.value, cx))
                  .child(mark(t, !many, on))
                  .child(div().flex_1().min_w(0).text_size(TEXT()).child(label))
          }

          return grown(v_flex())
            .gap(GAP)
            .when(c.label !== undefined, (it) => it.child(small(shown(resolve(c.label, data)))))
            .child(
              (c.displayStyle === "chips" ? h_flex().flex_wrap() : v_flex()).gap(GAP).children(options.map(option)),
            )
        }

        case "TextField": {
          const input = inputs.get(id)
          const area = areas.get(id)

          const frame = div()
            .px(CONTROL_INSET_X)
            .rounded(RADIUS)
            .border(1)
            .border_color(t.input)
            .bg(t.background)
            .text_size(TEXT())
            .text_color(t.foreground)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())

          return grown(v_flex())
            .gap(INLINE_GAP_TIGHT)
            .child(small(shown(resolve(c.label, data))))
            .when(input !== undefined, (it) =>
              it.child(
                frame
                  .h(ROW_HEIGHT + INLINE_GAP_TIGHT * 2)
                  .flex()
                  .items_center()
                  .child(Input.new(input).h_full()),
              ),
            )
            .when(area !== undefined, (it) =>
              it.child(
                frame
                  .py(GAP)
                  .h(LONG_TEXT_ROWS * (LINE + INLINE_GAP_TIGHT) + GAP * 2)
                  .child(Textarea.new(area).size_full()),
              ),
            )
        }

        default:
          return div()
            .text_size(SMALL())
            .text_color(t.dim)
            .child(`Unsupported component: ${c?.component ?? id}`)
      }
    }

    return node("root")
  }

  return {
    render,
    release: () => {
      for (const field of [...inputs.values(), ...areas.values()]) field.release()
    },
  }
}

export const a2ui: Engine<Surface> = {
  id: "a2ui",
  prompt: () => compiled.skill,
  parse: (source) => {
    const components = new Map<string, Component>()
    const data: Json = {}

    try {
      for (const message of JSON.parse(source)) {
        const part = message.createSurface ?? message.updateComponents

        for (const component of part?.components ?? []) components.set(component.id, component)

        if (message.createSurface?.dataModel !== undefined) Object.assign(data, message.createSurface.dataModel)

        if (message.updateDataModel) set(data, message.updateDataModel.path ?? "/", message.updateDataModel.value)
      }
    } catch (error) {
      return { errors: [`not A2UI messages: ${String(error)}`] }
    }

    return components.has("root") ? { doc: { components, data } } : { errors: ["no root component"] }
  },
  mount,
}
