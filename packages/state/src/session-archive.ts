import { confirmTitle, nameList } from "./confirm-text.ts"
import type { VibestSession } from "./vibest-model.ts"

export const hasOwnWorktree = (
  { session }: VibestSession,
  projectDirectory: string | undefined,
  hasRepositories: boolean,
): boolean => hasRepositories && projectDirectory?.replace(/\/+$/, "") !== session.directory.replace(/\/+$/, "")

export const worksInFolderOfPerson = ({ session }: VibestSession, sessions: readonly VibestSession[]): boolean =>
  sessions.some(
    ({ session: other }) =>
      other.environmentId === session.environmentId &&
      other.directory === session.directory &&
      other.parentSessionId === null &&
      other.remoteParent === undefined,
  )

export const isLive = ({ session }: Pick<VibestSession, "session">): boolean => {
  if (session.state === "stopped" || session.state === "archived") return false

  if (session.state !== "open") return true

  const works = session.execution ? session.execution.outcome === null : session.task !== null

  return session.terminal !== null || works
}

export const archivePrompt = (
  session: VibestSession,
  removesWorktree: boolean,
  hasRepositories: boolean,
  helpers: readonly VibestSession[],
) => {
  const who = isLive(session) ? "agent" : "session"
  const kept = hasRepositories ? " and its branch is kept" : ""
  const first = `The ${who} ends for good and leaves the lists. Its messages stay readable${kept}.`

  const folder = removesWorktree
    ? "Before removing its worktree, Vibest saves unsaved files in Git for 90 days."
    : "The project folder is left alone."

  const names = helpers.map((helper) => helper.session.title || helper.session.sessionId)
  const they = names.length === 1 ? "1 agent it started keeps" : `${names.length} agents it started keep`
  const running = names.length === 0 ? "" : `\n\n${they} running: ${nameList(names)}.`

  return {
    title: confirmTitle("Archive", session.session.title || "this session"),
    detail: `${first} ${folder}${running}`,
  }
}

export const archiveRefusedPrompt = (name: string, message: string) => {
  const intro = "Messages are waiting that it has not taken. Archiving drops them."

  return { title: confirmTitle("Archive", name), detail: message === "" ? intro : `${intro}\n\n${message}` }
}

export interface ArchiveAnswer {
  readonly pane: string
  readonly processes: string
  readonly worktree: string
  readonly path: string
}

export const archiveNote = (answer: ArchiveAnswer, ownWorktree: boolean) => {
  if (answer.pane === "kept") return { warning: true, detail: "Its terminal could not be closed." }

  if (answer.processes === "alive") return { warning: true, detail: "Its processes are still running." }

  if (answer.processes === "unknown") return { warning: true, detail: "Its processes could not be confirmed stopped." }

  if (answer.worktree !== "kept" || !ownWorktree) return { warning: false, detail: "" }

  return { warning: false, detail: answer.path ? `Its worktree was kept: ${answer.path}.` : "Its worktree was kept." }
}
