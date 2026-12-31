import { confirmTitle } from "@vibest/state/confirm-text"
import { type Destination, destination, handoffChoice, handoffWords, movesProgram } from "@vibest/state/handoff"
import { harnessView } from "@vibest/state/harness-list"
import { sameSession, type VibestSession } from "@vibest/state/vibest-model"
import { v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { checking, closeOverlay, knownAgents, notify, type Program, props } from "herdr"

import { dialogButton, dialogFooter } from "../../shared/dialog-footer.ts"
import { type HarnessVisual, harnessVisual } from "../../shared/harness-visual.ts"
import { harnessRowIcon } from "../../shared/icon-button.ts"
import { menuHint, menuLabel, menuRow } from "../../shared/menu.ts"
import { noAgentTitle } from "../../shared/no-agent-notice.ts"
import { NO_AGENT_REMOTE } from "../../shared/no-agent.ts"
import { BODY, TITLE } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { DIALOG_HEADER_PAD_B, DIALOG_PAD, DIALOG_PANEL_PAD_T } from "../../shared/tokens.ts"
import {
  handoffSession,
  harnessModels,
  launch,
  SharedVibestState,
  usageLimits,
  VibestdError,
} from "../../shared/vibest-source.ts"

interface HandoffProps {
  readonly overlay?: string
  readonly environmentId?: string
  readonly sessionId?: string
}

type Choice = NonNullable<ReturnType<typeof handoffChoice>>

type Models = Awaited<ReturnType<typeof harnessModels>>

type Page =
  | { readonly kind: "wait"; readonly words: string; readonly moving?: boolean }
  | { readonly kind: "programs" }
  | { readonly kind: "models"; readonly to: Destination; readonly models: Models }
  | { readonly kind: "confirm"; readonly choice: Choice; readonly name: string }

const given = (): HandoffProps => props() ?? {}

export default class Handoff extends View {
  feed = new SharedVibestState()
  known: readonly Program[] = []
  usage: Awaited<ReturnType<typeof usageLimits>> = []
  refused = new Map<string, string>()
  page: Page = { kind: "wait", words: "Checking accounts…" }
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.feed = new SharedVibestState()
    this.known = []
    this.usage = []
    this.refused = new Map()
    this.page = { kind: "wait", words: "Checking accounts…" }

    const { environmentId } = given()

    if (checking() || environmentId === undefined) return

    cx.spawn(async (task) => {
      this.known = await knownAgents().catch((): Program[] => [])

      try {
        this.usage = await usageLimits(environmentId)
        this.page = { kind: "programs" }
      } catch (error) {
        const why = error instanceof VibestdError ? error.message : ""

        this.page = { kind: "wait", words: `Couldn't check accounts. ${why}` }
      }

      task.notify()
    })
  }

  session(): VibestSession | undefined {
    const { environmentId = "", sessionId = "" } = given()

    return this.feed.state.sessions.find((s) => sameSession(s.session, { environmentId, sessionId }))
  }

  show(page: Page, cx: Context): void {
    this.page = page
    cx.notify()
  }

  close(): void {
    const { overlay } = given()

    if (overlay) closeOverlay(overlay)
  }

  pickProgram(to: Destination, session: VibestSession, cx: Context): void {
    const name = harnessVisual(to.harness, this.known).label

    this.show({ kind: "wait", words: "Loading models…" }, cx)
    this.cx.spawn(async (task) => {
      const models = await harnessModels(to.harness, session.session.environmentId).catch((): null => null)
      const offered = models?.filter((model) => handoffChoice(to, model) !== null) ?? []
      const alone = models?.length === 0 ? handoffChoice(to) : null

      if (alone) this.page = { kind: "confirm", choice: alone, name }
      else if (offered.length > 0) this.page = { kind: "models", to, models: offered }
      else {
        this.refused.set(to.harness, models ? "No models available for this account" : "Couldn't load models")
        this.page = { kind: "programs" }
      }

      task.notify()
    })
  }

  handOff(session: VibestSession, choice: Choice, name: string, cx: Context): void {
    const { environmentId, sessionId, projectId } = session.session
    const title = session.session.title || sessionId
    const moving = movesProgram(session)

    this.show({ kind: "wait", words: `Handing off ${title} to ${name}…`, moving }, cx)
    this.cx.spawn(async (task) => {
      try {
        if (moving)
          await launch(
            projectId,
            { sessionId, harnessSession: "move", ...choice, runtime: "hc", focus: false },
            environmentId,
          )
        else await handoffSession(session.session, choice)

        notify({ title: `Handed off ${title} to ${name}`, level: "info" })
        this.close()
      } catch (error) {
        const why = error instanceof VibestdError ? error.message : ""

        this.page = { kind: "wait", words: `Couldn't hand off ${title}. ${why}` }
      }

      task.notify()
    })
  }

  row(
    t: Theme,
    id: string,
    label: string,
    look: Pick<HarnessVisual, "icon" | "picture"> | null,
    hint: string,
    pick: ((cx: Context) => void) | null,
  ) {
    return menuRow(t, id, label, false, pick !== null)
      .when(pick !== null, (el) => el.on_click((_e, cx) => pick!(cx)))
      .when(look !== null, (el) => el.child(harnessRowIcon(look!.icon, pick !== null, look!.picture)))
      .child(menuLabel(label))
      .when(hint !== "", (el) => el.child(menuHint(t, hint)))
  }

  programs(t: Theme, session: VibestSession): Element[] {
    const view = harnessView(this.feed.state, this.feed.harnesses, session.session.environmentId)

    if (view.harnesses.length === 0) {
      const isHere = session.session.environmentId === this.feed.state.localEnvironmentId

      const words = view.loading
        ? "Checking coding agents…"
        : view.failed
          ? "Couldn't load coding agents"
          : isHere
            ? noAgentTitle()
            : NO_AGENT_REMOTE

      return [div().text_color(t.muted).child(words)]
    }

    return view.harnesses.map((harness) => {
      const look = harnessVisual(harness.id, this.known)
      const refused = this.refused.get(harness.id)
      const offer = destination(harness, this.usage, Date.now())
      const to = refused === undefined ? offer.to : null

      return this.row(
        t,
        `handoff-${harness.id}`,
        look.label,
        look,
        refused ?? offer.why,
        to === null ? null : (cx) => this.pickProgram(to, session, cx),
      )
    })
  }

  content(t: Theme, session: VibestSession): Element[] {
    const page = this.page

    if (page.kind === "wait") return [div().text_color(t.muted).child(page.words)]

    if (page.kind === "programs") return this.programs(t, session)

    if (page.kind === "confirm")
      return [div().whitespace_normal().text_color(t.muted).child(handoffWords(session, page.name))]

    const name = harnessVisual(page.to.harness, this.known).label

    return [
      this.row(t, "handoff-back", "Back to programs", null, "", (cx) => this.show({ kind: "programs" }, cx)),
      ...page.models.map((model, at) => {
        const label = model.provider ? `${model.provider} / ${model.name}` : model.name

        return this.row(t, `handoff-model-${at}`, label, null, model.default ? "Default" : "", (cx) =>
          this.show({ kind: "confirm", choice: handoffChoice(page.to, model)!, name: `${name} · ${label}` }, cx),
        )
      }),
    ]
  }

  render(): Element {
    const t = themeColors()
    const session = checking() ? undefined : this.session()

    const moving = this.page.kind === "wait" && this.page.moving === true
    const confirm = this.page.kind === "confirm" && session !== undefined ? this.page : null

    const title = confirm !== null ? confirmTitle("Hand off", session!.session.title || "this session") : "Hand off to…"

    return v_flex()
      .id("vibest-handoff")
      .w_full()
      .min_h(0)
      .text_size(BODY)
      .text_color(t.foreground)
      .child(
        div()
          .flex_none()
          .px(DIALOG_PAD)
          .pt(DIALOG_PAD)
          .pb(DIALOG_HEADER_PAD_B)
          .text_size(TITLE)
          .font_semibold()
          .child(title),
      )
      .child(
        v_flex()
          .id("handoff-content")
          .w_full()
          .min_h(0)
          .px(DIALOG_PAD)
          .pt(DIALOG_PANEL_PAD_T)
          .pb(DIALOG_PAD)
          .gap(4)
          .overflow_y_scroll()
          .children(session ? this.content(t, session) : []),
      )
      .child(
        dialogFooter(t, {
          trailing: [
            dialogButton(t, "handoff-cancel", "Cancel", "Cancel", false, moving, () => this.close()),
            ...(confirm === null
              ? []
              : [
                  dialogButton(t, "handoff-send", "Hand off", "Hand off", true, false, (cx) =>
                    this.handOff(session!, confirm.choice, confirm.name, cx),
                  ),
                ]),
          ],
        }),
      )
  }
}
