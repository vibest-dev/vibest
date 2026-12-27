import { harnessView } from "@vibest/state/harness-list"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { hasRepositories } from "@vibest/state/project-groups"
import { chosenHarness } from "@vibest/state/start"
import type { VibestHarness } from "@vibest/state/vibest-model"
import { type AsyncContext, type Context, type Element, type FocusHandle, View } from "gpui-kit"
import { checking, closeOverlay, exec, pickFolder, props, run } from "herdr"

import { firstStartNow, lastUsedProject } from "../../shared/first-start-now.ts"
import { type FirstStart } from "../../shared/first-start.ts"
import { runFix, runFixAbovePopup } from "../../shared/harness-fix.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { followView, newTop, startRequest, startTop } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { addProject, everTalked, SharedVibestState } from "../../shared/vibest-source.ts"
import { INSTALL_LINE } from "./install-line.ts"
import { type Folder, offeredHarnesses, startFirst } from "./start.ts"
import { VibestProgram } from "./vibest-program.ts"
import { firstPageView, type PageShown, popupView, terminalBar } from "./view.ts"

interface FirstStartProps {
  readonly overlay?: string
  readonly terminalTitle?: string
}

interface AwaitedProject {
  readonly projectId: string
  readonly found: (group: ProjectGroup) => void
}

const given = (): FirstStartProps => props() ?? {}

const inGitRepository = async (directory: string): Promise<boolean> =>
  (await exec("git", ["rev-parse", "--show-toplevel"], { cwd: directory }).catch((): null => null))?.code === 0

export default class FirstStartView extends View {
  feed: SharedVibestState
  program: VibestProgram
  known: FirstStart["vibest"]
  copied: boolean
  picked: string | null
  folder: Folder | null
  starting: boolean
  note: string
  asked: boolean
  awaited: AwaitedProject | null
  handle: FocusHandle
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.program = new VibestProgram(cx)
    this.known = "waiting"
    this.copied = false
    this.picked = null
    this.folder = null
    this.starting = false
    this.note = ""
    this.asked = false
    this.awaited = null
    this.handle = cx.focus_handle()
    this.cx = cx

    if (given().overlay && given().terminalTitle === undefined) this.handle.focus()
  }

  close(): void {
    this.handle.release()
  }

  dismiss(): void {
    const { overlay } = given()

    if (overlay) closeOverlay(overlay)
  }

  copy(cx: Context): void {
    cx.write_to_clipboard(INSTALL_LINE)
    this.copied = true
    cx.notify()
  }

  closeIfTalkedBefore(): void {
    if (this.asked) return

    this.asked = true
    this.cx.spawn(async () => {
      if (await everTalked().catch(() => false)) this.dismiss()
    })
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

  localGroup(projectId: string): ProjectGroup | undefined {
    const { state } = this.feed

    return projectGroups(state).find((group) =>
      group.members.some(
        (m) => m.environmentId === state.localEnvironmentId && m.project.project.projectId === projectId,
      ),
    )
  }

  listed(projectId: string): Promise<ProjectGroup> {
    const group = this.localGroup(projectId)

    return group ? Promise.resolve(group) : new Promise((found) => (this.awaited = { projectId, found }))
  }

  followAwaited(): void {
    const group = this.awaited && this.localGroup(this.awaited.projectId)

    if (!group) return

    this.awaited!.found(group)

    this.awaited = null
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
          listed: (projectId) => this.listed(projectId),
          open: async (group, id) => {
            newTop(group, true, this.feed.state.localEnvironmentId)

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
      this.program.follow(state.note)

      if (overlay) this.followAwaited()
      else followView()
    }

    const { vibest, page } = firstStartNow({ installed: this.program.installed })

    if (vibest !== "waiting" && vibest !== "looking") this.known = vibest

    if (!checking() && overlay && vibest === "ready") this.closeIfTalkedBefore()

    const list = harnessView(state, this.feed.harnesses, state.localEnvironmentId)

    const shown: PageShown = {
      page: vibest === "ready" ? page : this.known === "ready" ? "waiting" : this.known,
      program: {
        starting: this.program.starting,
        failed: this.program.failed,
        copied: this.copied,
        start: (cx) => this.program.start(cx),
        copy: (cx) => this.copy(cx),
      },
      harnesses: { ...offeredHarnesses(list.harnesses), loading: list.loading, failed: list.failed },
      chooseFolder: () => run("vibest-sidebar.add-project"),
      fix: runFix,
    }

    if (!overlay) return firstPageView(t, shown)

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
