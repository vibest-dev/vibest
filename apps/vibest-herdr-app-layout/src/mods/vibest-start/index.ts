import { harnessFixLabel, harnessProblem, harnessView } from "@vibest/state/harness-list"
import type { StartTask } from "@vibest/state/project-page"
import { chosenHarness, firstPrompt, shortPath, stillNames, switchDraft, usable, withTask } from "@vibest/state/start"
import { type EnvironmentPlace, type VibestHarness } from "@vibest/state/vibest-model"
import { h_flex, Textarea, TextareaState, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, svg, View } from "gpui-kit"
import { checking, home, knownAgents, type Program, props, run } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { controlName, environmentName } from "../../shared/control-name.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { CHROME_ICON, harnessRowIcon, INLINE_ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { menuHint, menuLabel, menuPopover, menuRow, selectButton } from "../../shared/menu.ts"
import { heldConversation } from "../../shared/project-tabs-store.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import {
  chooseEnvironment,
  projectHomeKey,
  startPlace,
  startRequest,
  startTop,
  takeStartTask,
} from "../../shared/session-ui.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_INSET_Y,
  CLEAR,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
  ROW_HEIGHT,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import { toolTile } from "../../shared/tool-tile.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"

const WIDTH = 720
const MENU_WIDTH = 260
const SEND_ICON = 14
const INPUT_ROWS = 3
const INPUT_MAX_ROWS = 12
const SAY_STARTING_MS = 500

type Menu = "harness" | "place" | null

const placeName = (place: EnvironmentPlace): string => place.label ?? "This machine"

export default class Start extends View {
  feed: SharedVibestState
  known: readonly Program[]
  starting: string | null
  note: string
  home: boolean
  input: TextareaState
  picked: string | null
  menu: Menu
  focusedFor: string | null
  openedFor: number | undefined
  drafts: Map<string, string>
  begun: Map<string, StartTask>
  tiles: ProjectTiles
  heldSince: number | null
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.home = props()?.home === true
    this.feed = new SharedVibestState()
    this.starting = null
    this.note = ""
    this.known = []
    this.picked = null
    this.menu = null
    this.focusedFor = null
    this.drafts = new Map()
    this.begun = new Map()
    this.tiles = new ProjectTiles(cx)
    this.heldSince = null
    this.cx = cx

    if (checking() || this.home) return

    this.input = TextareaState.new({ placeholder: "What should the agent do?", rows: INPUT_ROWS })
    this.input.set_auto_grow(INPUT_ROWS, INPUT_MAX_ROWS)
    this.input.on("change", (_e, change) => change.notify())
    this.input.on("submit", (e, submit) => {
      if (!e.shift) this.send(submit)
    })
    cx.spawn(async (task) => {
      this.known = await knownAgents().catch((): Program[] => [])
      task.notify()
    })
  }

  setMenu(menu: Menu, cx: Context): void {
    this.menu = menu
    cx.notify()
  }

  pickPlace(environmentId: string, cx: Context): void {
    this.menu = null
    this.note = ""
    chooseEnvironment(environmentId)
    cx.notify()
  }

  pickHarness(id: string, cx: Context): void {
    this.menu = null
    this.picked = id
    cx.notify()
  }

  runFix(harness: VibestHarness, cx: Context): void {
    this.menu = null
    run("tab.new", { name: harness.fix!.join(" "), argv: [...harness.fix!] })
    cx.notify()
  }

  harnesses(): readonly VibestHarness[] {
    const request = startRequest()
    const place = request ? (startPlace(request) ?? null) : null

    return place === null || checking()
      ? []
      : harnessView(this.feed.state, this.feed.harnesses, place.environmentId).harnesses
  }

  send(cx: Context): void {
    const request = startRequest()
    const harness = chosenHarness(this.harnesses(), this.picked)

    if (!request || !harness || this.starting) return

    const prompt = firstPrompt(this.input.value())

    this.starting = harness.id
    this.note = ""
    const begun = this.begun.get(request.key)
    const issue = begun && stillNames(prompt, begun) ? begun.issue : undefined
    const launching = startTop(request, harness.id, prompt, issue)

    cx.spawn(async (task) => {
      const started = await launching.then(
        () => true,
        () => false,
      )

      if (started) {
        this.drafts.delete(request.key)
        this.begun.delete(request.key)

        if (this.focusedFor === request.key) this.input.set_value("")
      } else this.note = `Couldn't start ${harnessVisual(harness.id, this.known).label}`

      this.starting = null
      task.notify()
    })
    cx.notify()
  }

  picker(t: Theme, menu: Exclude<Menu, null>, trigger: Element, items: Element[]): Element {
    return menuPopover(
      t,
      `start-${menu}-picker`,
      this.menu === menu,
      (next, cx) => {
        if (next || this.menu === menu) this.setMenu(next ? menu : null, cx)
      },
      trigger,
      MENU_WIDTH,
      items,
    )
  }

  harnessPicker(t: Theme, harnesses: readonly VibestHarness[], chosen: VibestHarness | null, local: boolean): Element {
    const visual = chosen === null ? null : harnessVisual(chosen.id, this.known)

    const trigger = selectButton(
      t,
      "start-harness",
      controlName("Choose harness", visual?.label),
      this.menu === "harness",
      visual === null ? [div().child("No harness")] : [toolTile(visual.icon, CHROME_ICON), div().child(visual.label)],
    )

    const items = harnesses.map((harness) => {
      const look = harnessVisual(harness.id, this.known)
      const fix = local ? harnessFixLabel(harness) : undefined

      const problem =
        fix === undefined ? harnessProblem(harness.availability) : `${harnessProblem(harness.availability)} · ${fix}`

      return menuRow(
        t,
        `start-harness-${harness.id}`,
        fix === undefined ? controlName("Select", look.label) : controlName(fix, look.label),
        harness.id === chosen?.id,
        usable(harness) || fix !== undefined,
      )
        .on_click((_e, cx) => (fix === undefined ? this.pickHarness(harness.id, cx) : this.runFix(harness, cx)))
        .child(harnessRowIcon(look.icon, usable(harness)))
        .child(menuLabel(look.label))
        .when(problem !== "", (el) => el.child(menuHint(t, problem)))
    })

    return this.picker(t, "harness", trigger, items)
  }

  placePicker(t: Theme, places: readonly EnvironmentPlace[], place: EnvironmentPlace): Element {
    const icon = (each: EnvironmentPlace) =>
      svg(machineIcon(each.machine === undefined ? each.environmentId : each.machine))
        .size(INLINE_ICON)
        .flex_none()

    const trigger = selectButton(
      t,
      "start-place",
      controlName("Choose environment", environmentName(place, "This machine")),
      this.menu === "place",
      [icon(place), div().child(placeName(place))],
    )

    const items = places.map((each) =>
      menuRow(
        t,
        `start-place-${each.environmentId}`,
        controlName("Use environment", environmentName(each, "This machine")),
        each.environmentId === place.environmentId,
        true,
      )
        .on_click((_e, cx) => this.pickPlace(each.environmentId, cx))
        .child(icon(each))
        .child(menuLabel(placeName(each))),
    )

    return this.picker(t, "place", trigger, items)
  }

  status(loading: boolean, place: EnvironmentPlace | null): string {
    if (this.starting !== null) return `Starting ${this.starting}…`

    if (loading && place !== null) return `Loading harnesses on ${placeName(place).toLowerCase()}…`

    return ""
  }

  sendButton(t: Theme, enabled: boolean): Element {
    return actionPill(
      t,
      "start-send",
      "Send",
      svg("mods/vibest-start/arrow-up.svg").size(SEND_ICON),
      true,
      !enabled,
      (cx) => this.send(cx),
    )
      .w(ROW_HEIGHT)
      .px(0)
  }

  waiting(t: Theme, since: number): Element {
    if (this.heldSince !== since) {
      this.heldSince = since
      this.cx.timer.after(SAY_STARTING_MS, (later) => later.notify())
    }

    return v_flex()
      .size_full()
      .items_center()
      .justify_center()
      .bg(t.background)
      .when(Date.now() - since >= SAY_STARTING_MS, (el) =>
        el.child(div().text_size(META).text_color(t.muted).child("Starting…")),
      )
  }

  render(): Element {
    const t = themeColors()
    const request = startRequest()
    const groups = projectGroups(this.feed.state)

    if (this.home) {
      const key = projectHomeKey()
      const group = groups.find((g) => g.key === key)

      return v_flex()
        .size_full()
        .items_center()
        .justify_center()
        .gap(8)
        .child(
          div()
            .text_size(TITLE)
            .font_semibold()
            .text_color(t.foreground)
            .child(group?.label ?? ""),
        )
        .child(div().text_size(META).text_color(t.muted).child("No conversation is running."))
    }

    const held = heldConversation()

    if (held) return this.waiting(t, held.since)

    if (
      !checking() &&
      request &&
      (this.openedFor !== request.opened || this.focusedFor !== request.key || request.task)
    ) {
      let draft =
        this.focusedFor === request.key
          ? this.input.value()
          : switchDraft(this.drafts, this.focusedFor, this.input.value(), request.key)

      if (request.task) {
        draft = withTask(draft, this.begun.get(request.key)?.words ?? null, request.task.words)
        this.begun.set(request.key, request.task)
        takeStartTask(request)
      }

      this.focusedFor = request.key
      this.openedFor = request.opened
      this.cx.spawn(async () => {
        if (this.input.value() !== draft) this.input.set_value(draft)

        this.input.focus()
      })
    }

    const place = request ? (startPlace(request) ?? null) : null
    const group = groups.find((g) => g.key === request?.key)

    const listed =
      place === null || checking() ? null : harnessView(this.feed.state, this.feed.harnesses, place.environmentId)

    const harnesses = listed?.harnesses ?? []

    const chosen = chosenHarness(harnesses, this.picked)

    if (!checking() && group) this.tiles.find([group])

    const note = this.note || (listed?.failed ? "Couldn't load harnesses" : "")

    const status = this.status(listed?.loading === true, place)
    const where = place === null ? "" : shortPath(place.directory, home())

    const toolbar = h_flex()
      .gap(INLINE_GAP_TIGHT)
      .items_center()
      .when(harnesses.length > 0, (el) =>
        el.child(this.harnessPicker(t, harnesses, chosen, place?.environmentId === this.feed.state.localEnvironmentId)),
      )
      .when(place !== null && (request?.places.length ?? 0) > 1, (el) =>
        el.child(this.placePicker(t, request!.places, place!)),
      )

    return v_flex()
      .size_full()
      .px(16)
      .items_center()
      .justify_center()
      .bg(t.background)
      .child(
        v_flex()
          .w_full()
          .max_w(WIDTH)
          .gap(SECTION_GAP)
          .child(
            h_flex()
              .pb(4)
              .gap(INLINE_GAP)
              .items_center()
              .when(group !== undefined, (el) => el.child(this.tiles.tile(group!, null, t.background)))
              .child(
                div()
                  .flex_none()
                  .text_size(TITLE)
                  .font_semibold()
                  .text_color(t.foreground)
                  .child(request?.label ?? ""),
              )
              .when(where !== "", (el) =>
                el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.dim).child(where)),
              ),
          )
          .child(
            h_flex()
              .px(CARD_INSET_X)
              .py(CARD_INSET_Y)
              .gap(INLINE_GAP)
              .items_end()
              .rounded(RADIUS)
              .border(1)
              .border_color(t.border)
              .bg(t.background)
              .text_size(BODY)
              .when(!checking(), (el) =>
                el.child(
                  Textarea.new(this.input)
                    .flex_1()
                    .min_w(0)
                    .border_0()
                    .bg(CLEAR)
                    .text_size(BODY)
                    .text_color(t.foreground),
                ),
              )
              .when(!checking(), (el) => el.child(this.sendButton(t, chosen !== null && this.starting === null))),
          )
          .child(toolbar)
          .when(note !== "" || status !== "", (el) =>
            el.child(
              div()
                .text_size(META)
                .text_color(note === "" ? t.dim : t.blocked)
                .child(note || status),
            ),
          ),
      )
  }
}
