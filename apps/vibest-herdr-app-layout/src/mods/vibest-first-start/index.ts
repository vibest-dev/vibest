import { harnessView } from "@vibest/state/harness-list"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { hasRepositories } from "@vibest/state/project-groups"
import { chosenHarness } from "@vibest/state/start"
import type { VibestHarness } from "@vibest/state/vibest-model"
import { type AsyncContext, type Context, type Element, type FocusHandle, View } from "gpui-kit"
import { checking, closeOverlay, exec, pickFolder, props, run, shared } from "herdr"

import { firstStartNow, inTheMiddle, lastUsedProject } from "../../shared/first-start-now.ts"
import { type FirstStart } from "../../shared/first-start.ts"
import { runFix, runFixAbovePopup } from "../../shared/harness-fix.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { newTop, startRequest, startTop } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { addProject, SharedVibestState } from "../../shared/vibest-source.ts"
import { SIGNAL } from "../../shared/view-state-slots.ts"
import { Awaited, type Folder, nothingLeftToSay, offeredHarnesses, projectFirst, startFirst } from "./start.ts"
import { type ProgramView, VibestProgram } from "./vibest-program.ts"
import { firstPageView, type PageShown, popupView, terminalBar } from "./view.ts"

interface FirstStartProps {
  readonly overlay?: string
  readonly terminalTitle?: string
}

const vibestProgram = new VibestProgram(exec)

const programView = (cx: AsyncContext): ProgramView => ({
  notify: () => cx.notify(),
  spawn: (task) => {
    cx.spawn((running) => task((ms, then) => void running.timer.after(ms, then, { owner: null })), { owner: null })
  },
})

const given = (): FirstStartProps => props() ?? {}

const inGitRepository = async (directory: string): Promise<boolean> =>
  (await exec("git", ["rev-parse", "--show-toplevel"], { cwd: directory }).catch((): null => null))?.code === 0

export default class FirstStartView extends View {
  feed: SharedVibestState
  programView: ProgramView
  known: FirstStart["vibest"]
  copied: boolean
  picked: string | null
  folder: Folder | null
  starting: boolean
  note: string
  awaited: Awaited<ProjectGroup>
  handle: FocusHandle
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.programView = programView(cx)
    this.known = "waiting"
    this.copied = false
    this.picked = null
    this.folder = null
    this.starting = false
    this.note = ""
    this.awaited = new Awaited((ms, then) => this.cx.timer.after(ms, then))
    this.handle = cx.focus_handle()
    this.cx = cx

    if (given().terminalTitle !== undefined) return

    vibestProgram.join(this.programView)

    if (given().overlay) this.handle.focus()
  }

  close(): void {
    vibestProgram.leave(this.programView)
    this.handle.release()
  }

  dismiss(): void {
    const { overlay } = given()

    if (overlay) closeOverlay(overlay)
  }

  copy(line: string, cx: Context): void {
    cx.write_to_clipboard(line)
    this.copied = true
    cx.notify()
  }

  chooseFolder(): void {
    this.cx.spawn(async (task) => {
      const directory = await pickFolder({ prompt: "Choose" })

      if (directory === null) return

      this.folder = { projectId: null, directory, git: await inGitRepository(directory) }
      this.note = ""
      task.notify()
    })
  }

  localProject(projectId: string): ProjectGroup | undefined {
    const { state } = this.feed

    return projectFirst(projectGroups(state), state.localEnvironmentId, projectId)
  }

  begin(folder: Folder, harness: VibestHarness, cx: Context): void {
    if (this.starting) return

    this.starting = true
    this.note = ""
    cx.notify()
    this.cx.spawn(async (task) => {
      try {
        await startFirst(folder, harness.id, {
          addProject,
          listed: (projectId) => this.awaited.wait(() => this.localProject(projectId)),
          open: async (group, id) => {
            newTop(group, true, undefined, undefined, true)

            await startTop(startRequest()!, { harness: id }, "")
          },
        })
        this.dismiss()
      } catch {
        this.note = `Couldn't start ${harnessVisual(harness.id, []).label}`
        this.starting = false
        task.notify()
      }
    })
  }

  projectFolder(): Folder | null {
    const { state } = this.feed

    const member = lastUsedProject(projectGroups(state))?.members.find(
      (m) => m.environmentId === state.localEnvironmentId,
    )

    if (!member) return null

    const { projectId, directory } = member.project.project

    return { projectId, directory, git: hasRepositories(member) }
  }

  render(): Element {
    const t = themeColors()
    const { overlay, terminalTitle } = given()

    if (terminalTitle !== undefined) return terminalBar(t, terminalTitle, () => this.dismiss())

    const { state } = this.feed

    if (!checking()) {
      vibestProgram.follow(state.note, this.programView)

      if (overlay) this.awaited.follow(state.note === "")

      if (overlay && nothingLeftToSay(state, this.starting)) this.dismiss()
    }

    const { vibest, page } = firstStartNow(state, inTheMiddle(), { installed: vibestProgram.installed })

    if (vibest !== "waiting" && vibest !== "looking") this.known = vibest

    const list = harnessView(state, this.feed.harnesses, state.localEnvironmentId)

    const shown: PageShown = {
      page: vibest === "ready" ? page : this.known === "ready" ? "waiting" : this.known,
      program: {
        starting: vibestProgram.starting,
        failed: vibestProgram.failed,
        copied: this.copied,
        start: () => vibestProgram.start(this.programView),
        copy: (line, cx) => this.copy(line, cx),
      },
      harnesses: { ...offeredHarnesses(list.harnesses), loading: list.loading, failed: list.failed },
      chooseFolder: () => run("vibest-sidebar.add-project"),
      fix: runFix,
      openUpdate: () => run("vibest-sidebar.open-update"),
    }

    if (!overlay) {
      const hiddenBehindDialog = shown.page === "vibest-old" && Boolean(shared(SIGNAL.vibestUpdateOpen))

      return firstPageView(t, hiddenBehindDialog ? { ...shown, page: null } : shown)
    }

    const folder = this.folder ?? this.projectFolder()
    const chosen = chosenHarness(list.harnesses, this.picked)

    return popupView(t, {
      ...shown,
      page: this.known === "ready" ? null : this.known,
      handle: this.handle,
      folder,
      chosen,
      starting: this.starting,
      note: this.note,
      chooseFolder: () => this.chooseFolder(),
      fix: (harness) => void runFixAbovePopup(harness),
      pick: (harness, cx) => {
        this.picked = harness.id
        cx.notify()
      },
      begin: (cx) => {
        if (folder && chosen) this.begin(folder, chosen, cx)
      },
      dismiss: () => this.dismiss(),
    })
  }
}
