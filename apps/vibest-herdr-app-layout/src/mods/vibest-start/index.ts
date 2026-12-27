import { harnessFixLabel, harnessProblem, harnessView } from "@vibest/state/harness-list"
import type { StartPlace, StartTask } from "@vibest/state/project-page"
import { chosenHarness, firstPrompt, shortPath, stillNames, switchDraft, usable, withTask } from "@vibest/state/start"
import { type EnvironmentPlace, isDisconnected, type VibestHarness } from "@vibest/state/vibest-model"
import { h_flex, Textarea, TextareaState, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, svg, View } from "gpui-kit"
import { checking, home, knownAgents, type Program, props } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { controlName, environmentName, otherComputer } from "../../shared/control-name.ts"
import { runFix } from "../../shared/harness-fix.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { CHROME_ICON, harnessRowIcon, INLINE_ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { describedMenuRow, menuHint, menuLabel, menuPopover, menuRow, selectButton } from "../../shared/menu.ts"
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
import { startPlaces } from "../../shared/start-places.ts"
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
import { agentRoles, SharedVibestState } from "../../shared/vibest-source.ts"
import { chosenRole, type Role } from "./roles.ts"

const WIDTH = 720
const MENU_WIDTH = 260
const ROLE_MENU_WIDTH = 360
const SEND_ICON = 14
const INPUT_ROWS = 3
const INPUT_MAX_ROWS = 12
const SAY_STARTING_MS = 500

type Menu = "harness" | "role" | "place" | null

export default class Start extends View {
  feed: SharedVibestState
  known: readonly Program[]
  starting: string | null
  note: string
  home: boolean
  input: TextareaState
  picked: string | null
  roles: readonly Role[]
  rolesFor: string | null
  pickedRole: string | null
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
    this.roles = []
    this.rolesFor = null
    this.pickedRole = null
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

  pickPlace(environmentId: string, places: readonly StartPlace[], cx: Context): void {
    this.menu = null
    this.note = ""
    chooseEnvironment(environmentId, places)
    cx.notify()
  }

  pickHarness(id: string, cx: Context): void {
    this.menu = null
    this.picked = id
    cx.notify()
  }

  pickRole(id: string, cx: Context): void {
    this.menu = null
    this.pickedRole = id
    cx.notify()
  }

  readRoles(opened: number | undefined, environmentId: string): void {
    const wanted = `${opened} ${environmentId}`

    if (this.rolesFor === wanted) return

    this.rolesFor = wanted
    this.roles = []
    this.pickedRole = null

    this.cx.spawn(async (task) => {
      const roles = await agentRoles(environmentId).catch((): Role[] => [])

      if (this.rolesFor === wanted) this.roles = roles

      task.notify()
    })
  }

  runFix(harness: VibestHarness, cx: Context): void {
    this.menu = null
    runFix(harness)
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

    const launching = startTop(
      request,
      { harness: harness.id, ...(this.pickedRole !== null && { agent: this.pickedRole }) },
      prompt,
      issue,
    )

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

  picker(t: Theme, menu: Exclude<Menu, null>, trigger: Element, items: Element[], width = MENU_WIDTH): Element {
    return menuPopover(
      t,
      `start-${menu}-picker`,
      this.menu === menu,
      (next, cx) => {
        if (next || this.menu === menu) this.setMenu(next ? menu : null, cx)
      },
      trigger,
      width,
      items,
    )
  }

  harnessPicker(t: Theme, harnesses: readonly VibestHarness[], chosen: VibestHarness | null, local: boolean): Element {
    const visual = chosen === null ? null : harnessVisual(chosen.id, this.known)

    const trigger = selectButton(
      t,
      "start-harness",
      controlName("Choose coding agent", visual?.label),
      this.menu === "harness",
      visual === null
        ? [div().child("No coding agent")]
        : [toolTile(visual.icon, CHROME_ICON), div().child(visual.label)],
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

  rolePicker(t: Theme, chosen: Role): Element {
    const trigger = selectButton(t, "start-role", controlName("Choose role", chosen.agentId), this.menu === "role", [
      div().child(chosen.agentId),
    ])

    const items = this.roles.map(({ agentId, description }) =>
      describedMenuRow(
        t,
        menuRow(t, `start-role-${agentId}`, controlName("Select", agentId), agentId === chosen.agentId, true),
        agentId,
        description,
      ).on_click((_e, cx) => this.pickRole(agentId, cx)),
    )

    return this.picker(t, "role", trigger, items, ROLE_MENU_WIDTH)
  }

  placePicker(t: Theme, places: readonly StartPlace[], place: EnvironmentPlace): Element {
    const icon = (each: EnvironmentPlace) =>
      svg(machineIcon(each.machine === undefined ? each.environmentId : each.machine))
        .size(INLINE_ICON)
        .flex_none()

    const trigger = selectButton(
      t,
      "start-place",
      controlName("Choose environment", environmentName(place)),
      this.menu === "place",
      [icon(place), div().child(environmentName(place))],
    )

    const items = places.map((each) =>
      menuRow(
        t,
        `start-place-${each.environmentId}`,
        controlName("Use environment", environmentName(each)),
        each.environmentId === place.environmentId,
        true,
      )
        .on_click((_e, cx) => this.pickPlace(each.environmentId, places, cx))
        .child(icon(each))
        .child(menuLabel(environmentName(each))),
    )

    return this.picker(t, "place", trigger, items)
  }

  status(loading: boolean, place: EnvironmentPlace | null): string {
    if (this.starting !== null) return `Starting ${harnessVisual(this.starting, this.known).label}…`

    if (loading && place !== null) return "Looking for coding agents…"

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

        if (request.opened !== undefined) this.input.focus()
      })
    }

    const place = request ? (startPlace(request) ?? null) : null
    const group = groups.find((g) => g.key === request?.key)

    const listed =
      place === null || checking() ? null : harnessView(this.feed.state, this.feed.harnesses, place.environmentId)

    const harnesses = listed?.harnesses ?? []

    const chosen = chosenHarness(harnesses, this.picked)

    if (request && place !== null && harnesses.length > 0) this.readRoles(request.opened, place.environmentId)

    const role = chosenRole(this.roles, this.pickedRole)

    if (!checking() && group) this.tiles.find([group])

    const away = place !== null && isDisconnected(this.feed.state, place.environmentId)
    const places = group ? startPlaces(group) : (request?.places ?? [])

    const failed = away ? `${place!.label} is disconnected.` : "Couldn't load your coding agents"
    const note = this.note || (listed?.failed ? failed : "")

    const status = this.status(listed?.loading === true, place)
    const machine = place === null ? null : otherComputer(place)
    const where = place === null ? "" : machine === null ? shortPath(place.directory, home()) : place.directory

    const toolbar = h_flex()
      .gap(INLINE_GAP_TIGHT)
      .items_center()
      .when(harnesses.length > 0, (el) =>
        el.child(this.harnessPicker(t, harnesses, chosen, place?.environmentId === this.feed.state.localEnvironmentId)),
      )
      .when(harnesses.length > 0 && role !== null, (el) => el.child(this.rolePicker(t, role!)))
      .when(place !== null && places.length > 1, (el) => el.child(this.placePicker(t, places, place!)))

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
              .when(machine !== null, (el) =>
                el.child(div().flex_none().text_size(META).text_color(t.muted).child(machine!)),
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
