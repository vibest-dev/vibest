import type { StartPlace } from "../../src/project-page.ts"
import { sessionKey } from "../../src/vibest-model.ts"
import { ownsWorktree, parseWorktrees, placeIn, repositoriesOf } from "../../src/worktrees.ts"
import { id, LOCAL } from "../scenarios.ts"
import { answers } from "./case.ts"
import { groupOf, type Scenario } from "./scenario.ts"

const parse = answers("parseWorktrees", (i: { porcelain: string }) => parseWorktrees(i.porcelain))

const owns = answers("ownsWorktree", (i: { directory: string; worktree: string }) =>
  ownsWorktree(i.directory, i.worktree),
)

const repositories = answers("repositoriesOf", (i: { paths: readonly string[] }) => repositoriesOf(i.paths))

const place = answers(
  "placeIn",
  (i: { scenario: Scenario; project: string; top: string | null; focused: string | null; page: StartPlace | null }) => {
    const group = groupOf(i.scenario, i.project)
    const find = (sessionId: string | null) => group.sessions.find((s) => s.session.sessionId === sessionId) ?? null
    const session = find(i.focused)
    const found = placeIn({ group, top: find(i.top) }, session && { group, session }, i.page ?? undefined)

    return found && { ...found, session: found.session ? sessionKey(found.session) : null }
  },
)

const VIBEST = "github.com/acme/vibest"

export const worktrees = () => [
  parse("each worktree with its branch; one whose folder is gone is left out", {
    porcelain: [
      "worktree /repo",
      "HEAD 1111111aaaa",
      "branch refs/heads/main",
      "",
      "worktree /trees/ab12",
      "HEAD 2222222bbbb",
      "branch refs/heads/feat/cli",
      "",
      "worktree /trees/cd34",
      "HEAD 3333333cccc",
      "detached",
      "",
      "worktree /trees/gone",
      "HEAD 4444444dddd",
      "branch refs/heads/old",
      "prunable gitdir file points to non-existent location",
      "",
    ].join("\n"),
  }),
  owns("a session owns the worktree it works in", { directory: "/trees/ab12/", worktree: "/trees/ab12" }),
  owns("a session in a folder of several repositories owns the worktree of each", {
    directory: "/trees/ab12",
    worktree: "/trees/ab12/api",
  }),
  owns("a session elsewhere does not", { directory: "/repo", worktree: "/trees/ab12" }),
  repositories("one repository needs no name", { paths: ["/repo"] }),
  repositories("several repositories are named after their folders", { paths: ["/shop/api", "/shop/web/"] }),
  place("the focused session decides the folder, and every session of the project on that machine is an owner", {
    scenario: "machines",
    project: VIBEST,
    top: id("ses", 1),
    focused: id("ses", 5),
    page: null,
  }),
  place("without a focused session the main session decides", {
    scenario: "machines",
    project: VIBEST,
    top: id("ses", 1),
    focused: null,
    page: null,
  }),
  place("a start page shows the folder of the project on the machine it starts on", {
    scenario: "machines",
    project: VIBEST,
    top: null,
    focused: null,
    page: {
      environmentId: LOCAL,
      label: null,
      machine: null,
      projectId: id("prj", 1),
      directory: "/Users/me/code/vibest",
    },
  }),
  place("a machine whose files cannot be read has no place", {
    scenario: "attention",
    project: "h/tool",
    top: null,
    focused: null,
    page: null,
  }),
]
