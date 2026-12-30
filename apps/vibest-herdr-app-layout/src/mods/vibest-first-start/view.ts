import { harnessFixLabel, harnessProblem } from "@vibest/state/harness-list"
import { projectMark } from "@vibest/state/project-mark"
import { shortPath, usable } from "@vibest/state/start"
import { LAYOUT_TOO_OLD, type VibestHarness } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, type FocusHandle, svg } from "gpui-kit"
import { home } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button } from "../../shared/controls.ts"
import { dialogButton, dialogFooter } from "../../shared/dialog-footer.ts"
import type { FirstPage } from "../../shared/first-start.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { CHROME_ICON, harnessRowIcon, icon, iconButton } from "../../shared/icon-button.ts"
import { appTile } from "../../shared/mark-tile.ts"
import { menuHint, menuLabel } from "../../shared/menu.ts"
import { noAgentLinks, noAgentTitle } from "../../shared/no-agent-notice.ts"
import { BODY, BODY_LINE, META, META_LINE, monoFont, TITLE } from "../../shared/text-size.ts"
import { destructiveColor, type Theme } from "../../shared/theme-colors.ts"
import { thisComputer } from "../../shared/this-computer.ts"
import {
  BUTTON_HEIGHT,
  CARD_INSET_X,
  DIALOG_PAD,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  RADIUS,
  raisedSurface,
} from "../../shared/tokens.ts"
import { UPGRADE_COMMAND } from "../../shared/vibest-shell.ts"
import { updateTitle } from "../../shared/vibest-update.ts"
import { INSTALL_LINE } from "./install-line.ts"
import type { Folder, Offered } from "./start.ts"

const FIELD_HEIGHT = 38
const ROW = 32
const POPUP_INSET = DIALOG_PAD
const FOUND_WIDTH = 360
const LINE_WIDTH = 520
const WORDS_WIDTH = 400

const GIVE_LINE = "Give this line to the coding agent you already use. It asks you before it installs anything."

const GIT_HINT = "Best in a Git repository: each started agent gets its own worktree."

type Click = (cx: Context) => void

export interface HarnessesShown extends Offered {
  readonly loading: boolean
  readonly failed: boolean
}

export interface ProgramShown {
  readonly starting: boolean
  readonly failed: boolean
  readonly copied: boolean
  readonly start: Click
  readonly copy: (line: string, cx: Context) => void
}

export interface PageShown {
  readonly page: FirstPage | null
  readonly program: ProgramShown
  readonly harnesses: HarnessesShown
  readonly chooseFolder: Click
  readonly fix: (harness: VibestHarness, cx: Context) => void
  readonly openUpdate: Click
}

export interface PopupShown extends PageShown {
  readonly handle: FocusHandle
  readonly folder: Folder | null
  readonly chosen: VibestHarness | null
  readonly starting: boolean
  readonly note: string
  readonly pick: (harness: VibestHarness, cx: Context) => void
  readonly begin: Click
  readonly dismiss: Click
}

const bigButton = (t: Theme, id: string, label: string, primary: boolean, disabled: boolean, onClick: Click): Element =>
  actionPill(t, id, label, label, primary, disabled, onClick).h(BUTTON_HEIGHT).px(16)

const startButton = (t: Theme, { starting, start }: ProgramShown): Element =>
  starting
    ? bigButton(t, "vibest-start", "Starting…", false, true, start)
    : bigButton(t, "vibest-start", "Start Vibest", true, false, start)

const copyButton = (t: Theme, { copied, copy }: ProgramShown, line: string): Element =>
  bigButton(t, "line-copy", copied ? "Copied" : "Copy", true, false, (cx) => copy(line, cx))

const lineCard = (t: Theme, line: string): Element =>
  raisedSurface(t, div().w_full().px(CARD_INSET_X).py(10))
    .font_family(monoFont())
    .text_size(BODY)
    .text_color(t.foreground)
    .child(line)

const failure = (t: Theme, text: string): Element => div().text_size(BODY).text_color(destructiveColor(t)).child(text)

const harnessRow = (
  t: Theme,
  harness: VibestHarness,
  row: Element,
  fix: (harness: VibestHarness, cx: Context) => void,
): Element => {
  const { icon: look, label } = harnessVisual(harness.id, [])
  const fixLabel = harnessFixLabel(harness)

  return row
    .h(ROW)
    .px(INLINE_GAP)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .child(harnessRowIcon(look, harness.availability !== "missing"))
    .child(menuLabel(label))
    .child(menuHint(t, usable(harness) ? "Ready" : harnessProblem(harness.availability)))
    .when(fixLabel !== undefined, (el) =>
      el.child(
        actionPill(t, `fix-${harness.id}`, controlName(fixLabel!, label), fixLabel!, false, false, (cx) =>
          fix(harness, cx),
        ),
      ),
    )
}

const harnessesStatus = (t: Theme, { loading, failed, rows }: HarnessesShown): Element[] => {
  if (rows.length > 0) return []

  const words = failed ? "Couldn't load your coding agents" : loading ? "Looking for coding agents…" : ""

  return [div().h(ROW).px(INLINE_GAP).flex().items_center().text_size(BODY).text_color(t.muted).child(words)]
}

const foundHarnesses = (t: Theme, shown: PageShown): Element => {
  const { harnesses, fix } = shown

  return v_flex()
    .w(FOUND_WIDTH)
    .max_w_full()
    .mt(32)
    .gap(INLINE_GAP_TIGHT)
    .child(
      div()
        .px(CARD_INSET_X)
        .text_size(harnesses.noneInstalled ? BODY : META)
        .font_medium()
        .text_color(harnesses.noneInstalled ? t.foreground : t.muted)
        .child(harnesses.noneInstalled ? noAgentTitle() : "Coding agents on this computer"),
    )
    .when(harnesses.noneInstalled, (el) =>
      el.child(div().px(CARD_INSET_X).child(noAgentLinks(t, "first-start-install-links"))),
    )
    .child(
      raisedSurface(t, v_flex().p(INLINE_GAP_TIGHT))
        .text_size(BODY)
        .children(harnessesStatus(t, harnesses))
        .children(harnesses.rows.map((harness) => harnessRow(t, harness, h_flex(), fix))),
    )
}

const words = (t: Theme, title: string, text: string): Element[] => [
  div().text_size(TITLE).font_semibold().text_color(t.foreground).child(title),
  ...(text === "" ? [] : [div().max_w(WORDS_WIDTH).text_center().text_color(t.muted).child(text)]),
]

const pageContent = (t: Theme, shown: PageShown): Element[] => {
  const { page, program } = shown

  if (page === "stopped")
    return [
      ...words(t, "Vibest isn't running", "Start it to see your projects and agents."),
      div().mt(INLINE_GAP).child(startButton(t, program)),
      ...(program.failed ? [failure(t, "Couldn't start Vibest")] : []),
    ]

  if (page === "missing")
    return [
      ...words(t, "Vibest isn't installed yet", GIVE_LINE),
      div().mt(INLINE_GAP).w(LINE_WIDTH).max_w_full().child(lineCard(t, INSTALL_LINE)),
      div()
        .mt(INLINE_GAP)
        .child(copyButton(t, program, INSTALL_LINE)),
    ]

  if (page === "folder")
    return [
      ...words(t, "Which folder do you want to work in?", "It becomes your first project."),
      div()
        .mt(INLINE_GAP)
        .child(bigButton(t, "folder-choose", "Choose folder", true, false, shown.chooseFolder)),
      foundHarnesses(t, shown),
    ]

  if (page === "layout-old")
    return words(t, LAYOUT_TOO_OLD, `Vibest on ${thisComputer()} is newer than the layout. Update the layout.`)

  if (page === "vibest-old")
    return [
      ...words(t, updateTitle(thisComputer()), "Update it, then the layout connects by itself."),
      div()
        .mt(INLINE_GAP)
        .child(bigButton(t, "vibest-open-update", "Update", true, false, shown.openUpdate)),
      div().mt(INLINE_GAP).child(lineCard(t, UPGRADE_COMMAND)),
      div()
        .mt(INLINE_GAP)
        .child(copyButton(t, program, UPGRADE_COMMAND)),
    ]

  return []
}

export const firstPageView = (t: Theme, shown: PageShown): Element =>
  v_flex()
    .id("vibest-first-page")
    .size_full()
    .p(16)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .justify_center()
    .text_size(BODY)
    .children(pageContent(t, shown))

const fieldLabel = (t: Theme, text: string): Element =>
  div().mt(16).mb(INLINE_GAP_TIGHT).text_size(BODY).font_medium().text_color(t.foreground).child(text)

const folderField = (t: Theme, { folder, chooseFolder }: PopupShown): Element => {
  if (folder === null)
    return button("popup-folder", "Choose folder")
      .w_full()
      .h(FIELD_HEIGHT)
      .gap(INLINE_GAP)
      .items_center()
      .justify_center()
      .rounded(RADIUS)
      .border(1)
      .border_color(t.border)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => chooseFolder(cx))
      .child(svg(icon("folder")).size(CHROME_ICON).flex_none().text_color(t.muted))
      .child("Choose folder")

  const name = folder.directory.split("/").filter(Boolean).at(-1) ?? folder.directory

  return h_flex()
    .h(FIELD_HEIGHT)
    .pl(CARD_INSET_X)
    .pr(INLINE_GAP)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .border(1)
    .border_color(t.border)
    .child(appTile(projectMark(name), null, null, t.popover))
    .child(div().flex_none().child(name))
    .child(
      div().flex_1().min_w(0).truncate().text_size(META).text_color(t.muted).child(shortPath(folder.directory, home())),
    )
    .child(actionPill(t, "popup-folder-change", "Change folder", "Change", false, false, chooseFolder))
}

const harnessField = (t: Theme, shown: PopupShown): Element => {
  const { harnesses, chosen, pick, fix } = shown

  return v_flex()
    .id("popup-harnesses")
    .role("radio_group")
    .p(INLINE_GAP_TIGHT)
    .rounded(RADIUS)
    .border(1)
    .border_color(t.border)
    .children(harnessesStatus(t, harnesses))
    .children(
      harnesses.rows.map((harness) => {
        if (!usable(harness)) return harnessRow(t, harness, h_flex(), fix)

        const on = harness.id === chosen?.id

        const row = button(`popup-harness-${harness.id}`, controlName("Use", harnessVisual(harness.id, []).label))
          .role("radio_button")
          .cursor_pointer()
          .when(on, (el) => el.bg(t.border))
          .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
          .on_click((_e, cx) => pick(harness, cx))

        return harnessRow(t, harness, row, fix).child(
          svg(icon("circle-check"))
            .size(CHROME_ICON)
            .flex_none()
            .when(!on, (el) => el.opacity(0)),
        )
      }),
    )
}

const popupBody = (t: Theme, shown: PopupShown): Element[] => {
  const { page, folder, harnesses } = shown

  if (page === "stopped") return [div().mt(16).child("Vibest isn't running.")]

  if (page === "missing")
    return [
      div().mt(16).child(`Vibest isn't installed yet. ${GIVE_LINE}`),
      div().mt(INLINE_GAP).child(lineCard(t, INSTALL_LINE)),
    ]

  if (page !== null) return []

  return [
    fieldLabel(t, "Folder"),
    folderField(t, shown),
    ...(folder?.git
      ? []
      : [
          div()
            .mt(INLINE_GAP_TIGHT)
            .whitespace_normal()
            .text_size(META)
            .line_height(META_LINE)
            .text_color(t.muted)
            .child(GIT_HINT),
        ]),
    fieldLabel(t, harnesses.noneInstalled ? noAgentTitle() : "Coding agent"),
    ...(harnesses.noneInstalled ? [div().mb(INLINE_GAP_TIGHT).child(noAgentLinks(t, "popup-install-links"))] : []),
    harnessField(t, shown),
  ]
}

const popupFooter = (t: Theme, shown: PopupShown): Element | null => {
  const { page, program, folder, chosen, starting, note } = shown

  if (page === "stopped")
    return dialogFooter(t, {
      leading: program.failed ? [failure(t, "Couldn't start Vibest")] : [],
      trailing: [
        dialogButton(
          t,
          "vibest-start",
          program.starting ? "Starting…" : "Start Vibest",
          program.starting ? "Starting…" : "Start Vibest",
          true,
          program.starting,
          program.start,
        ).px(16),
      ],
    })

  if (page === "missing")
    return dialogFooter(t, {
      trailing: [
        dialogButton(
          t,
          "line-copy",
          program.copied ? "Copied" : "Copy",
          program.copied ? "Copied" : "Copy",
          true,
          false,
          (cx) => program.copy(INSTALL_LINE, cx),
        ).px(16),
      ],
    })

  if (page !== null) return null

  return dialogFooter(t, {
    leading: note !== "" ? [failure(t, note)] : [],
    trailing: [
      dialogButton(
        t,
        "popup-start",
        starting ? "Starting…" : "Start",
        starting ? "Starting…" : "Start",
        true,
        starting || folder === null || chosen === null,
        shown.begin,
      ).px(16),
    ],
  })
}

export const popupView = (t: Theme, shown: PopupShown): Element => {
  const footer = popupFooter(t, shown)

  return v_flex()
    .id("vibest-welcome")
    .track_focus(shown.handle)
    .w_full()
    .min_h(0)
    .text_size(BODY)
    .text_color(t.foreground)
    .child(
      v_flex()
        .id("vibest-welcome-body")
        .w_full()
        .min_h(0)
        .overflow_y_scroll()
        .p(POPUP_INSET)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .child(div().text_size(TITLE).font_semibold().child("Welcome to Vibest"))
            .child(iconButton(t, "popup-close", "x", "Close", shown.dismiss)),
        )
        .child(
          div()
            .whitespace_normal()
            .line_height(BODY_LINE)
            .text_color(t.muted)
            .child("The open source alternative to Claude and Cursor Projects."),
        )
        .child(
          div()
            .mt(INLINE_GAP_TIGHT)
            .whitespace_normal()
            .line_height(BODY_LINE)
            .text_color(t.muted)
            .child("Local first. Works with the coding agents you already have."),
        )
        .children(popupBody(t, shown)),
    )
    .when(footer !== null, (el) => el.child(footer!))
}

export const terminalBar = (t: Theme, title: string, dismiss: Click): Element =>
  h_flex()
    .size_full()
    .pl(CARD_INSET_X)
    .pr(INLINE_GAP_TIGHT)
    .gap(INLINE_GAP)
    .items_center()
    .text_size(BODY)
    .text_color(t.foreground)
    .child(div().flex_1().min_w(0).truncate().child(title))
    .child(iconButton(t, "terminal-close", "x", "Close", dismiss))
