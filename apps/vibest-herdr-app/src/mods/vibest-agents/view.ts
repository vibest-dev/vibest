import { h_flex, Input, type InputState, TextView, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { icon, iconButton } from "../../shared/icon-button.ts"
import { liveMetrics } from "../../shared/live-metrics.ts"
import { machineIcon } from "../../shared/machine-icons.ts"
import {
  type AgentRow,
  extraLinks,
  groupAgents,
  type MachineMember,
  mainSession,
  type ProjectGroup,
} from "../../shared/project-groups.ts"
import { type Selected, showSession, statusMark } from "../../shared/session-ui.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { LOCAL, type VibestSession, type VibestState } from "../../shared/vibest-model.ts"
import type { VibestAttention, VibestProjectInfo, VibestTask, VibestTaskStatus } from "../../shared/vibest-source.ts"
import {
  artifactRelPath,
  type InspectorTab,
  isMarkdownFile,
  NOTES_DOC_ID,
  notesDocumentList,
  partitionTasks,
  sessionChipInfo,
} from "./panel-data.ts"

const CLEAR = "#00000000"

export interface ProjectBundle {
  readonly memberKey: string
  readonly directory: string
  readonly machine: string
  readonly loading: boolean
  readonly tasks: readonly VibestTask[]
  readonly tasksNote: string
  readonly attention: readonly VibestAttention[]
  readonly info: VibestProjectInfo | null
  readonly artifacts: readonly string[]
  readonly docs: Readonly<Record<string, string | null>>
  readonly docsLoading: ReadonlySet<string>
  readonly docsError: string
  readonly loadedAt: number
}

export interface InspectorUi {
  readonly tab: InspectorTab
  readonly completedOpen: boolean
  readonly replyingId: string | null
  readonly replySending: boolean
  readonly replyError: string
  readonly replyInput: InputState
  readonly selectedDoc: string
  selectTab(tab: InspectorTab, cx: Context): void
  refresh(cx: Context): void
  toggleCompleted(cx: Context): void
  toggleReply(id: string, cx: Context): void
  submitReply(id: string, cx: Context): void
  dismissAttention(id: string, cx: Context): void
  selectDoc(docId: string, cx: Context): void
  openArtifact(relPath: string, cx: Context): void
}

export const shownGroup = (groups: readonly ProjectGroup[], chosen: Selected | null): Selected | null => {
  const [first] = groups

  return chosen ?? (first ? { group: first, top: mainSession(first.tops) } : null)
}

const agentRow = (
  t: Theme,
  { session: s, depth }: AgentRow,
  now: number,
  all: readonly VibestSession[],
  group: ProjectGroup | undefined,
): Element => {
  const links = extraLinks(s, all)

  return v_flex()
    .id(`agent-${s.machine}-${s.id}`)
    .pl(8 + depth * 16)
    .pr(8)
    .py(8)
    .gap(4)
    .rounded(8)
    .flex_none()
    .hover((el) => el.bg(t.hover))
    .cursor_pointer()
    .on_click(() => showSession(s, group))
    .child(
      h_flex()
        .gap(4)
        .items_center()
        .child(
          div().flex_1().min_w(0).truncate().text_size(TEXT()).font_medium().text_color(t.foreground).child(s.name),
        )
        .child(statusMark(t, s.status, s.lastActive, now)),
    )
    .when(s.machine !== LOCAL || s.branch !== "", (row) =>
      row.child(
        h_flex()
          .gap(4)
          .items_center()
          .text_size(SMALL())
          .text_color(t.dim)
          .when(s.machine !== LOCAL, (el) =>
            el.child(svg(machineIcon(s.machine)).size(16).flex_none()).child(div().flex_none().child(s.machine)),
          )
          .child(div().flex_1().min_w(0).truncate().child(s.branch)),
      ),
    )
    .when(links.length > 0, (el) =>
      el.child(
        div()
          .truncate()
          .text_size(SMALL())
          .text_color(t.dim)
          .child(`→ ${links.join(", ")}`),
      ),
    )
}

const headerTabButton = (
  t: Theme,
  id: string,
  label: string,
  active: boolean,
  badge: Element | null,
  onClick: (cx: Context) => void,
): Element =>
  h_flex()
    .id(`inspector-tab-${id}`)
    .h(24)
    .px(8)
    .gap(5)
    .items_center()
    .rounded(6)
    .flex_none()
    .border(1)
    .border_color(active ? t.border : CLEAR)
    .when(active, (el) => el.bg(t.selected).text_color(t.foreground).font_medium())
    .when(!active, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .cursor_pointer()
    .on_click((_e, cx) => onClick(cx))
    .child(div().text_size(TEXT()).child(label))
    .when(badge !== null, (el) => el.child(badge!))

const taskStatusColor = (t: Theme, status: VibestTaskStatus) => {
  switch (status) {
    case "blocked":
      return t.blocked
    case "in_review":
      return t.accent
    case "done":
      return t.done
    case "canceled":
      return t.unknown
    default:
      return t.dim
  }
}

const taskStatusIcon = (t: Theme, status: VibestTaskStatus): Element => {
  if (status === "in_progress") {
    return svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
  }

  return h_flex()
    .size(12)
    .flex_none()
    .items_center()
    .justify_center()
    .child(div().size(8).flex_none().rounded_full().bg(taskStatusColor(t, status)))
}

const chipButton = (
  t: Theme,
  id: string,
  label: string,
  leadIcon: string | null,
  clickable: boolean,
  onClick: (cx: Context) => void,
): Element =>
  h_flex()
    .id(id)
    .h(20)
    .px(6)
    .gap(4)
    .items_center()
    .rounded(5)
    .flex_none()
    .border(1)
    .border_color(t.border)
    .bg(t.hover)
    .text_size(SMALL())
    .text_color(clickable ? t.muted : t.dim)
    .when(clickable, (el) =>
      el
        .cursor_pointer()
        .hover((s) => s.bg(t.selected).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation()
          onClick(cx)
        }),
    )
    .when(leadIcon !== null, (el) => el.child(svg(icon(leadIcon!)).size(11).flex_none().text_color(t.dim)))
    .child(div().max_w(140).truncate().child(label))

const actionPill = (
  t: Theme,
  id: string,
  label: string,
  primary: boolean,
  disabled: boolean,
  onClick: (cx: Context) => void,
): Element =>
  h_flex()
    .id(id)
    .h(24)
    .px(8)
    .items_center()
    .justify_center()
    .rounded(6)
    .flex_none()
    .border(1)
    .border_color(primary ? t.accent : t.border)
    .bg(primary ? t.accent : t.background)
    .text_size(SMALL())
    .text_color(disabled ? t.dim : primary ? t.accent_foreground : t.foreground)
    .when(!disabled, (el) =>
      el
        .cursor_pointer()
        .when(!primary, (s) => s.hover((h) => h.bg(t.selected)))
        .on_click((_e, cx) => {
          cx.stop_propagation()
          onClick(cx)
        }),
    )
    .child(label)

const attentionCard = (
  t: Theme,
  item: VibestAttention,
  tasksById: ReadonlyMap<string, VibestTask>,
  group: ProjectGroup | undefined,
  ui: InspectorUi,
): Element => {
  const linkedTask = item.taskId ? (tasksById.get(item.taskId) ?? null) : null
  const linkedSession = item.sessionId ? sessionChipInfo(item.sessionId, group?.sessions ?? []) : null
  const replying = ui.replyingId === item.id

  return v_flex()
    .id(`attention-${item.id}`)
    .p(8)
    .gap(6)
    .rounded(8)
    .flex_none()
    .border(1)
    .border_color(t.blocked)
    .bg(t.hover)
    .child(div().text_size(TEXT()).text_color(t.foreground).child(item.summary))
    .when(linkedTask !== null || linkedSession !== null, (el) =>
      el.child(
        h_flex()
          .gap(6)
          .flex_wrap()
          .items_center()
          .when(linkedTask !== null, (row) =>
            row.child(
              div()
                .px(6)
                .py(1)
                .rounded(5)
                .bg(t.selected)
                .border(1)
                .border_color(t.border)
                .text_size(SMALL())
                .text_color(t.muted)
                .child(`T-${linkedTask!.number}`),
            ),
          )
          .when(linkedSession !== null, (row) =>
            row.child(
              chipButton(
                t,
                `att-ses-${item.id}`,
                linkedSession!.label,
                "terminal",
                Boolean(linkedSession!.session?.terminal),
                () => {
                  if (linkedSession!.session) showSession(linkedSession!.session, group)
                },
              ),
            ),
          ),
      ),
    )
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .child(
          actionPill(t, `att-reply-${item.id}`, replying ? "Cancel" : "Reply", false, ui.replySending, (cx) =>
            ui.toggleReply(item.id, cx),
          ),
        )
        .child(
          actionPill(t, `att-dismiss-${item.id}`, "Dismiss", false, ui.replySending, (cx) =>
            ui.dismissAttention(item.id, cx),
          ),
        ),
    )
    .when(replying, (el) =>
      el
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(
              div()
                .flex_1()
                .min_w(0)
                .h(26)
                .px(8)
                .flex()
                .items_center()
                .rounded(6)
                .bg(t.background)
                .border(1)
                .border_color(t.border)
                .child(Input.new(ui.replyInput).h_full().text_size(SMALL()).text_color(t.foreground)),
            )
            .child(
              actionPill(t, `att-send-${item.id}`, ui.replySending ? "Sending…" : "Send", true, ui.replySending, (cx) =>
                ui.submitReply(item.id, cx),
              ),
            ),
        )
        .when(ui.replyError !== "", (errRow) =>
          errRow.child(div().text_size(SMALL()).text_color(t.blocked).child(ui.replyError)),
        ),
    )
}

const taskRow = (t: Theme, task: VibestTask, group: ProjectGroup | undefined, ui: InspectorUi): Element => {
  const hasLinks = task.sessions.length > 0 || task.artifacts.length > 0

  return v_flex()
    .id(`task-${task.id}`)
    .px(8)
    .py(6)
    .gap(5)
    .rounded(8)
    .flex_none()
    .hover((el) => el.bg(t.hover))
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .child(taskStatusIcon(t, task.status))
        .child(div().flex_none().text_size(SMALL()).text_color(t.dim).child(`T-${task.number}`))
        .child(
          div()
            .flex_1()
            .min_w(0)
            .text_size(TEXT())
            .text_color(task.status === "done" || task.status === "canceled" ? t.muted : t.foreground)
            .child(task.title),
        ),
    )
    .when(hasLinks, (el) =>
      el.child(
        h_flex()
          .pl(18)
          .gap(4)
          .flex_wrap()
          .items_center()
          .children(
            task.sessions.map((sessionId, idx) => {
              const info = sessionChipInfo(sessionId, group?.sessions ?? [])

              return chipButton(
                t,
                `task-ses-${task.id}-${idx}`,
                info.label,
                "terminal",
                Boolean(info.session?.terminal),
                () => {
                  if (info.session) showSession(info.session, group)
                },
              )
            }),
          )
          .children(
            task.artifacts.map((ref, idx) => {
              const rel = artifactRelPath(ref)

              return chipButton(t, `task-art-${task.id}-${idx}`, rel ?? ref, "file-text", rel !== null, (cx) => {
                if (rel !== null) ui.openArtifact(rel, cx)
              })
            }),
          ),
      ),
    )
}

const agentsBody = (t: Theme, shown: Selected | null, state: VibestState, now: number): Element => {
  const group = shown?.group
  const rows = shown ? groupAgents(shown.group, shown.top) : []
  const offline = state.machines.filter((m) => m.state !== "connected")

  return v_flex()
    .id("agents-list")
    .flex_1()
    .min_h(0)
    .gap(4)
    .overflow_y_scrollbar()
    .when(group !== undefined || state.note !== "", (el) =>
      el.child(
        h_flex()
          .px(8)
          .pt(6)
          .pb(2)
          .gap(6)
          .flex_none()
          .items_center()
          .text_size(SMALL())
          .text_color(t.dim)
          .when(group !== undefined, (row) =>
            row.child(
              div()
                .flex_none()
                .text_color(t.muted)
                .child(shown?.top ? `${shown.group.label} / ${shown.top.name}` : (group?.label ?? "")),
            ),
          )
          .child(div().flex_1().min_w(0).truncate().text_right().child(state.note)),
      ),
    )
    .when(rows.length === 0, (el) =>
      el.child(
        div()
          .p(8)
          .text_size(TEXT())
          .text_color(t.muted)
          .child(group ? "No agents under this conversation." : "No vibest projects yet."),
      ),
    )
    .children(rows.map((row) => agentRow(t, row, now, state.sessions, group)))
    .children(
      offline.map((m) =>
        div()
          .id(`offline-${m.name}`)
          .px(8)
          .pt(8)
          .text_size(SMALL())
          .text_color(t.dim)
          .child(`${m.name}: ${m.reason || m.state}`),
      ),
    )
}

const tasksBody = (
  t: Theme,
  group: ProjectGroup | undefined,
  member: MachineMember | null,
  bundle: ProjectBundle | null,
  ui: InspectorUi,
): Element => {
  if (!group || !member) {
    return div().p(12).text_size(TEXT()).text_color(t.muted).child("No vibest project selected.")
  }

  const tasks = bundle?.tasks ?? []
  const attention = bundle?.attention ?? []
  const { active, completed } = partitionTasks(tasks)
  const tasksById = new Map(tasks.map((task) => [task.id, task]))
  const loading = bundle ? bundle.loading && bundle.loadedAt === 0 : true
  const note = bundle?.tasksNote ?? ""

  return v_flex()
    .id("tasks-list")
    .flex_1()
    .min_h(0)
    .p(8)
    .gap(8)
    .overflow_y_scrollbar()
    .when(attention.length > 0, (el) =>
      el.child(
        v_flex()
          .gap(6)
          .flex_none()
          .child(
            h_flex()
              .px(4)
              .gap(6)
              .items_center()
              .child(div().text_size(SMALL()).font_medium().text_color(t.blocked).child("Needs attention"))
              .child(
                div()
                  .px(5)
                  .rounded(4)
                  .bg(`${t.blocked}26`)
                  .text_size(SMALL())
                  .text_color(t.blocked)
                  .child(String(attention.length)),
              ),
          )
          .children(attention.map((item) => attentionCard(t, item, tasksById, group, ui))),
      ),
    )
    .when(note !== "", (el) => el.child(div().px(4).text_size(SMALL()).text_color(t.dim).child(note)))
    .when(loading, (el) => el.child(div().px(4).text_size(TEXT()).text_color(t.dim).child("Loading tasks…")))
    .when(!loading && note === "" && active.length === 0 && completed.length === 0 && attention.length === 0, (el) =>
      el.child(div().px(4).text_size(TEXT()).text_color(t.muted).child("No tasks in this project yet.")),
    )
    .when(active.length > 0, (el) =>
      el.child(
        v_flex()
          .gap(2)
          .flex_none()
          .when(attention.length > 0, (section) =>
            section.child(div().px(4).pb(2).text_size(SMALL()).text_color(t.dim).child("Tasks")),
          )
          .children(active.map((task) => taskRow(t, task, group, ui))),
      ),
    )
    .when(completed.length > 0, (el) =>
      el.child(
        v_flex()
          .gap(2)
          .flex_none()
          .child(
            h_flex()
              .id("tasks-completed-toggle")
              .h(26)
              .px(6)
              .gap(6)
              .items_center()
              .rounded(6)
              .cursor_pointer()
              .text_size(SMALL())
              .text_color(t.dim)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => ui.toggleCompleted(cx))
              .child(
                svg(icon(ui.completedOpen ? "chevron-down" : "chevron-right"))
                  .size(14)
                  .flex_none(),
              )
              .child(`Completed (${completed.length})`),
          )
          .when(ui.completedOpen, (section) => section.children(completed.map((task) => taskRow(t, task, group, ui)))),
      ),
    )
}

const notesBody = (
  t: Theme,
  group: ProjectGroup | undefined,
  member: MachineMember | null,
  bundle: ProjectBundle | null,
  ui: InspectorUi,
): Element => {
  if (!group || !member) {
    return div().p(12).text_size(TEXT()).text_color(t.muted).child("No vibest project selected.")
  }

  const docs = notesDocumentList(bundle?.artifacts ?? [], bundle?.tasks ?? [])
  const activeDoc = docs.find((d) => d.id === ui.selectedDoc) ?? docs[0]!
  const hasContent = bundle ? activeDoc.id in bundle.docs : false
  const content = hasContent ? (bundle?.docs[activeDoc.id] ?? null) : null
  const isLoading = !bundle || (!hasContent && (bundle.loading || bundle.docsLoading.has(activeDoc.id)))
  const isMarkdown = activeDoc.id === NOTES_DOC_ID || isMarkdownFile(activeDoc.id)
  const docKey = `${bundle?.memberKey ?? member.project.id}-${activeDoc.id}`

  return v_flex()
    .id("notes-panel")
    .flex_1()
    .min_h(0)
    .child(
      h_flex()
        .id("notes-doc-bar")
        .px(8)
        .py(6)
        .gap(4)
        .flex_none()
        .items_center()
        .border_b(1)
        .border_color(t.border)
        .overflow_x_scroll()
        .children(
          docs.map((doc, i) => {
            const on = doc.id === activeDoc.id

            return h_flex()
              .id(`notes-doc-${i}`)
              .h(24)
              .px(8)
              .gap(4)
              .items_center()
              .rounded(6)
              .flex_none()
              .border(1)
              .border_color(on ? t.border : CLEAR)
              .when(on, (el) => el.bg(t.selected).text_color(t.foreground))
              .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
              .cursor_pointer()
              .on_click((_e, cx) => ui.selectDoc(doc.id, cx))
              .child(
                svg(icon("file-text"))
                  .size(12)
                  .flex_none()
                  .text_color(on ? t.muted : t.dim),
              )
              .child(div().text_size(SMALL()).child(doc.label))
          }),
        ),
    )
    .child(
      v_flex()
        .id("notes-content")
        .flex_1()
        .min_h(0)
        .when(bundle?.docsError !== undefined && bundle.docsError !== "", (el) =>
          el.child(div().p(12).text_size(SMALL()).text_color(t.dim).child(bundle!.docsError)),
        )
        .when(isLoading, (el) => el.child(div().p(12).text_size(TEXT()).text_color(t.dim).child("Loading…")))
        .when(!isLoading && (content === null || content.trim() === ""), (el) =>
          el.child(
            div()
              .p(12)
              .text_size(TEXT())
              .text_color(t.muted)
              .child(
                activeDoc.id === NOTES_DOC_ID
                  ? "No notes.md in this project yet."
                  : `No content in ${activeDoc.label}.`,
              ),
          ),
        )
        .when(!isLoading && content !== null && content.trim() !== "" && isMarkdown, (el) =>
          el.child(
            div()
              .size_full()
              .min_h(0)
              .p(12)
              .text_color(t.foreground)
              .child(TextView.markdown(`md-${docKey}`, content!).selectable(true).scrollable(true)),
          ),
        )
        .when(!isLoading && content !== null && content.trim() !== "" && !isMarkdown, (el) =>
          el.child(
            v_flex()
              .id(`txt-${docKey}`)
              .size_full()
              .min_h(0)
              .overflow_y_scrollbar()
              .p(12)
              .child(div().text_size(SMALL()).text_color(t.foreground).child(content!)),
          ),
        ),
    )
}

const inspectorBody = (
  t: Theme,
  shown: Selected | null,
  member: MachineMember | null,
  bundle: ProjectBundle | null,
  state: VibestState,
  now: number,
  ui: InspectorUi,
): Element => {
  switch (ui.tab) {
    case "agents":
      return agentsBody(t, shown, state, now)
    case "tasks":
      return tasksBody(t, shown?.group, member, bundle, ui)
    case "notes":
      return notesBody(t, shown?.group, member, bundle, ui)
  }
}

export const inspectorView = (
  t: Theme,
  shown: Selected | null,
  member: MachineMember | null,
  bundle: ProjectBundle | null,
  state: VibestState,
  now: number,
  ui: InspectorUi,
): Element => {
  const agentCount = shown ? groupAgents(shown.group, shown.top).length : 0
  const openAttentionCount = bundle?.attention.length ?? 0
  const activeTaskCount = bundle ? partitionTasks(bundle.tasks).active.length : 0
  const artifactCount = bundle?.artifacts.length ?? 0

  const agentsBadge = agentCount > 0 ? div().text_size(SMALL()).text_color(t.dim).child(String(agentCount)) : null

  const tasksBadge =
    openAttentionCount > 0
      ? h_flex()
          .gap(4)
          .items_center()
          .child(div().size(6).flex_none().rounded_full().bg(t.blocked))
          .child(div().text_size(SMALL()).text_color(t.blocked).child(String(openAttentionCount)))
      : activeTaskCount > 0
        ? div().text_size(SMALL()).text_color(t.dim).child(String(activeTaskCount))
        : null

  const notesBadge = artifactCount > 0 ? div().text_size(SMALL()).text_color(t.dim).child(String(artifactCount)) : null

  return v_flex()
    .id("agents")
    .size_full()
    .min_h(0)
    .bg(t.background)
    .border(1)
    .border_color(t.border)
    .rounded(8)
    .overflow_hidden()
    .child(
      h_flex()
        .h(liveMetrics().head)
        .flex_none()
        .px(6)
        .py(4)
        .gap(4)
        .items_center()
        .border_b(1)
        .border_color(t.border)
        .child(
          headerTabButton(t, "agents", "Agents", ui.tab === "agents", agentsBadge, (cx) => ui.selectTab("agents", cx)),
        )
        .child(headerTabButton(t, "tasks", "Tasks", ui.tab === "tasks", tasksBadge, (cx) => ui.selectTab("tasks", cx)))
        .child(headerTabButton(t, "notes", "Notes", ui.tab === "notes", notesBadge, (cx) => ui.selectTab("notes", cx)))
        .child(div().flex_1().min_w(0))
        .child(iconButton(t, "inspector-refresh", "mods/vibest-agents/refresh-cw.svg", (cx) => ui.refresh(cx))),
    )
    .child(inspectorBody(t, shown, member, bundle, state, now, ui))
}
