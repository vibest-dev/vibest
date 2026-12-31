import { ago } from "@vibest/state/automations"
import { lastSpoke } from "@vibest/state/earlier"
import { harnessFixLabel, harnessProblem, harnessView } from "@vibest/state/harness-list"
import { fullName } from "@vibest/state/project-groups"
import type { StartTask } from "@vibest/state/project-page"
import { chosenHarness, firstPrompt, shortPath, stillNames, switchDraft, usable, withTask } from "@vibest/state/start"
import {
  type EnvironmentPlace,
  isDisconnected,
  type VibestHarness,
  type VibestSession,
} from "@vibest/state/vibest-model"
import { h_flex, Textarea, TextareaState, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, svg, View } from "gpui-kit"
import { checking, home, knownAgents, type Program, props } from "herdr"

import { actionPill, iconPlace } from "../../shared/card.ts"
import { controlName, environmentName, otherComputer } from "../../shared/control-name.ts"
import { readableLine } from "../../shared/controls.ts"
import { runFix } from "../../shared/harness-fix.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { CHROME_ICON, harnessRowIcon, icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import { describedMenuRow, menuHint, menuLabel, menuPopover, menuRow, selectButton } from "../../shared/menu.ts"
import { noAgentCenterNotice, noAgentNotice } from "../../shared/no-agent-notice.ts"
import { missingHere } from "../../shared/no-agent.ts"
import { heldConversation } from "../../shared/project-tabs-store.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import { RowList } from "../../shared/row-list.ts"
import {
  chooseEnvironment,
  projectHomeKey,
  resumeTop,
  startPlace,
  startRequest,
  startTop,
  takeStartTask,
} from "../../shared/session-ui.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import { destructiveColor, type Theme, themeColors } from "../../shared/theme-colors.ts"
import {
  ALERT_RADIUS,
  BUTTON_ICON_LG,
  BUTTON_SM_HEIGHT,
  BUTTON_SM_PAD_X,
  CARD_INSET_X,
  CARD_INSET_Y,
  CARD_RADIUS,
  CLEAR,
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
  ROW_HEIGHT,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import { thingTile, TILE_SM } from "../../shared/tool-tile.ts"
import { agentRoles, projectEarlier, SharedVibestState } from "../../shared/vibest-source.ts"
import { chosenRole, isSoleHarness, isSoleRole, type Role } from "./roles.ts"

const WIDTH = 720
const MENU_WIDTH = 260
const ROLE_MENU_WIDTH = 360
const INPUT_ROWS = 3
const INPUT_MAX_ROWS = 12
const SAY_STARTING_MS = 500

type Menu = "harness" | "role" | "place" | null

type Conversation = VibestSession["session"]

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
  earlier: readonly Conversation[]
  earlierFor: string | null
  earlierRead: string | null
  earlierList: RowList<Conversation>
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
    this.earlier = []
    this.earlierFor = null
    this.earlierRead = null
    this.menu = null
    this.focusedFor = null
    this.drafts = new Map()
    this.begun = new Map()
    this.tiles = new ProjectTiles(cx)
    this.heldSince = null
    this.cx = cx

    if (checking() || this.home) return

    this.earlierList = new RowList(cx.focus_handle(), (session) => session.sessionId)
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

  readEarlier(projectId: string, environmentId: string, changed: string): void {
    const of = `${environmentId} ${projectId}`
    const wanted = `${of} ${changed}`

    if (this.earlierRead === wanted) return

    if (this.earlierFor !== of) this.earlier = []

    this.earlierFor = of
    this.earlierRead = wanted

    this.cx.spawn(async (task) => {
      const earlier = await projectEarlier(projectId, environmentId).catch((): Conversation[] => [])

      if (this.earlierRead === wanted) this.earlier = earlier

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

    this.follow(launching, harness.id, cx, () => {
      this.drafts.delete(request.key)
      this.begun.delete(request.key)

      if (this.focusedFor === request.key) this.input.set_value("")
    })
  }

  resume({ sessionId, harness }: Conversation, cx: Context): void {
    const request = startRequest()

    if (!request || this.starting) return

    this.starting = harness
    this.note = ""
    this.follow(resumeTop(request, sessionId), harness, cx)
  }

  follow(launching: Promise<void>, harness: string, cx: Context, started?: () => void): void {
    cx.spawn(async (task) => {
      const ok = await launching.then(
        () => true,
        () => false,
      )

      if (ok) started?.()
      else this.note = `Couldn't start ${harnessVisual(harness, this.known).label}`

      this.starting = null
      task.notify()
    })
    cx.notify()
  }

  earlierRows(t: Theme): Element {
    const now = Date.now()

    return v_flex()
      .gap(INLINE_GAP_TIGHT)
      .child(div().px(CONTROL_INSET_X).text_size(META).font_medium().text_color(t.muted).child("Earlier"))
      .child(
        v_flex()
          .h(this.earlier.length * ROW_HEIGHT)
          .child(
            this.earlierList.view(t, {
              id: "start-earlier",
              label: "Earlier conversations",
              rows: this.earlier,
              height: ROW_HEIGHT,
              draw: (session) => this.earlierRow(t, session, now),
              activate: (session, cx) => this.resume(session, cx),
            }),
          ),
      )
  }

  earlierRow(t: Theme, session: Conversation, now: number): Element {
    const title = session.title === session.sessionId ? "Untitled session" : session.title
    const name = controlName("Open", title)

    return h_flex()
      .id(`earlier-${session.sessionId}`)
      .accessibility_label(name)
      .w_full()
      .h(ROW_HEIGHT)
      .flex_none()
      .px(CONTROL_INSET_X)
      .gap(INLINE_GAP)
      .items_center()
      .rounded(RADIUS)
      .cursor_pointer()
      .child(
        readableLine(`earlier-title-${session.sessionId}`, title, name)
          .flex_1()
          .text_size(BODY)
          .text_color(t.foreground)
          .tooltip(title),
      )
      .child(
        div()
          .flex_none()
          .text_size(META)
          .text_color(t.muted)
          .child(`${harnessVisual(session.harness, this.known).label} · ${ago(lastSpoke(session), now)}`),
      )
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

  fixedChoice(t: Theme, id: string, label: string, leading?: Element): Element {
    return h_flex()
      .id(id)
      .accessibility_label(label)
      .h(BUTTON_SM_HEIGHT)
      .px(BUTTON_SM_PAD_X)
      .gap(INLINE_GAP_TIGHT)
      .flex_none()
      .items_center()
      .text_size(BODY)
      .font_medium()
      .text_color(t.muted)
      .when(leading !== undefined, (el) => el.child(leading!))
      .child(label)
  }

  harnessPicker(t: Theme, harnesses: readonly VibestHarness[], chosen: VibestHarness | null, local: boolean): Element {
    const visual = chosen === null ? null : harnessVisual(chosen.id, this.known)

    if (visual !== null && isSoleHarness(harnesses, chosen)) {
      return this.fixedChoice(
        t,
        "start-harness",
        visual.label,
        iconPlace(thingTile(visual.icon, TILE_SM, visual.picture)),
      )
    }

    const trigger = selectButton(
      t,
      "start-harness",
      controlName("Choose coding agent", visual?.label),
      this.menu === "harness",
      visual === null
        ? [div().child("No coding agent")]
        : [iconPlace(thingTile(visual.icon, TILE_SM, visual.picture)), div().child(visual.label)],
    )

    const listed = harnesses.filter((harness) => harness.availability !== "missing")
    const offered = listed.length > 0 ? listed : harnesses

    const items = offered.map((harness) => {
      const look = harnessVisual(harness.id, this.known)
      const fix = local ? harnessFixLabel(harness) : undefined
      const selected = harness.id === chosen?.id

      const problem =
        fix === undefined ? harnessProblem(harness.availability) : `${harnessProblem(harness.availability)} · ${fix}`

      return menuRow(
        t,
        `start-harness-${harness.id}`,
        fix === undefined ? controlName("Select", look.label) : controlName(fix, look.label),
        selected,
        usable(harness) || fix !== undefined,
      )
        .on_click((_e, cx) => (fix === undefined ? this.pickHarness(harness.id, cx) : this.runFix(harness, cx)))
        .child(harnessRowIcon(look.icon, usable(harness), look.picture))
        .child(menuLabel(look.label))
        .when(problem !== "", (el) => el.child(menuHint(t, problem)))
        .when(selected, (el) =>
          el.child(iconPlace(svg(icon("check")).size(INLINE_ICON).flex_none().text_color(t.foreground))),
        )
    })

    return this.picker(t, "harness", trigger, items)
  }

  rolePicker(t: Theme, chosen: Role): Element {
    if (isSoleRole(this.roles, chosen)) return this.fixedChoice(t, "start-role", chosen.agentId)

    const trigger = selectButton(t, "start-role", controlName("Choose role", chosen.agentId), this.menu === "role", [
      div().child(chosen.agentId),
    ])

    const items = this.roles.map(({ agentId, description }) => {
      const selected = agentId === chosen.agentId

      return menuRow(t, `start-role-${agentId}`, controlName("Select", agentId), selected, true)
        .h_auto()
        .py(INLINE_GAP_TIGHT)
        .on_click((_e, cx) => this.pickRole(agentId, cx))
        .child(describedMenuRow(t, div().flex_1().min_w(0), agentId, description).py(0))
        .when(selected, (el) =>
          el.child(iconPlace(svg(icon("check")).size(INLINE_ICON).flex_none().text_color(t.foreground))),
        )
    })

    return this.picker(t, "role", trigger, items, ROLE_MENU_WIDTH)
  }

  placePicker(t: Theme, places: readonly EnvironmentPlace[], place: EnvironmentPlace): Element {
    const placeIcon = (each: EnvironmentPlace) =>
      svg(machineIcon(each.machine === undefined ? each.environmentId : each.machine))
        .size(INLINE_ICON)
        .flex_none()

    const trigger = selectButton(
      t,
      "start-place",
      controlName("Choose environment", environmentName(place)),
      this.menu === "place",
      [placeIcon(place), div().child(environmentName(place))],
    )

    const items = places.map((each) => {
      const selected = each.environmentId === place.environmentId

      return menuRow(
        t,
        `start-place-${each.environmentId}`,
        controlName("Use environment", environmentName(each)),
        selected,
        true,
      )
        .on_click((_e, cx) => this.pickPlace(each.environmentId, cx))
        .child(placeIcon(each))
        .child(menuLabel(environmentName(each)))
        .when(selected, (el) =>
          el.child(iconPlace(svg(icon("check")).size(INLINE_ICON).flex_none().text_color(t.foreground))),
        )
    })

    return this.picker(t, "place", trigger, items)
  }

  status(
    loading: boolean,
    place: EnvironmentPlace | null,
    harnesses: readonly VibestHarness[],
    chosen: VibestHarness | null,
    isMissingHere: boolean,
  ): string {
    if (this.starting !== null) return `Starting ${harnessVisual(this.starting, this.known).label}…`

    if (loading && place !== null) return "Looking for coding agents…"

    if (chosen === null && harnesses.length > 0 && !isMissingHere) {
      const programs = harnesses.map((harness) => harnessVisual(harness.id, this.known).label).join(", ")

      return `Install one of these programs and sign in to it: ${programs}.`
    }

    return ""
  }

  sendButton(t: Theme, enabled: boolean): Element {
    return actionPill(t, "start-send", "Send", svg(icon("arrow-up")).size(CHROME_ICON), true, !enabled, (cx) =>
      this.send(cx),
    )
      .size(BUTTON_ICON_LG)
      .rounded(CARD_RADIUS)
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
        el.child(div().text_size(BODY).text_color(t.muted).child("Starting…")),
      )
  }

  render(): Element {
    const t = themeColors()
    const request = startRequest()
    const groups = projectGroups(this.feed.state)

    if (this.home) {
      const key = projectHomeKey()
      const group = groups.find((g) => g.key === key)

      const noAgent =
        !checking() && missingHere(this.feed.state, this.feed.harnesses, this.feed.state.localEnvironmentId)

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
            .child(group ? fullName(group) : ""),
        )
        .child(div().text_size(BODY).text_color(t.muted).child("No conversation is running"))
        .child(
          div()
            .text_size(BODY)
            .text_color(t.muted)
            .child("Point at the project in the sidebar, then choose Agent or Terminal."),
        )
        .when(noAgent, (el) => el.child(noAgentCenterNotice(t, "home-no-agent")))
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

    if (!checking() && place !== null) {
      this.readEarlier(
        place.projectId,
        place.environmentId,
        `${request?.opened} ${group?.sessions.map((s) => `${s.session.sessionId}:${s.session.state}`).join()}`,
      )
    }

    const away = place !== null && place.label !== null && isDisconnected(this.feed.state, place.environmentId)
    const failed = away ? `${place!.label} is disconnected.` : "Couldn't load your coding agents"
    const note = this.note || (listed?.failed ? failed : "")
    const isMissingHere = place !== null && missingHere(this.feed.state, this.feed.harnesses, place.environmentId)

    const status = this.status(listed?.loading === true, place, harnesses, chosen, isMissingHere)
    const machine = place === null ? null : otherComputer(place)
    const where = place === null ? "" : machine === null ? shortPath(place.directory, home()) : place.directory

    const toolbar = h_flex()
      .ml(-BUTTON_SM_PAD_X)
      .flex_wrap()
      .gap(INLINE_GAP)
      .items_center()
      .when(harnesses.length > 0, (el) =>
        el.child(this.harnessPicker(t, harnesses, chosen, place?.environmentId === this.feed.state.localEnvironmentId)),
      )
      .when(harnesses.length > 0 && role !== null, (el) => el.child(this.rolePicker(t, role!)))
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
              .when(machine !== null, (el) =>
                el.child(div().flex_none().text_size(META).text_color(t.muted).child(machine!)),
              )
              .when(where !== "", (el) =>
                el.child(
                  div()
                    .id("start-where")
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_size(META)
                    .text_color(t.muted)
                    .tooltip(place!.directory)
                    .child(where),
                ),
              ),
          )
          .child(
            h_flex()
              .px(CARD_INSET_X)
              .py(CARD_INSET_Y)
              .gap(INLINE_GAP)
              .items_end()
              .rounded(ALERT_RADIUS)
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
                .id("start-says")
                .text_size(BODY)
                .text_color(note === "" ? t.muted : destructiveColor(t))
                .child(note || status),
            ),
          )
          .when(note === "" && status === "" && isMissingHere, (el) => el.child(noAgentNotice(t, "start-says")))
          .when(!checking() && this.earlier.length > 0, (el) => el.child(this.earlierRows(t))),
      )
  }
}
