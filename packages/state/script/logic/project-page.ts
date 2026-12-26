import {
  closeStartPage,
  followedTop,
  type OpenSpace,
  projectAfterLastTab,
  type ShownConversation,
  type StartRequest,
} from "../../src/project-page.ts"
import { sessionKey } from "../../src/vibest-model.ts"
import { LOCAL, MINI } from "../scenarios.ts"
import { answers } from "./case.ts"
import { groupOf, groupsOf, type Scenario, sessionRef } from "./scenario.ts"

const VIBEST = "github.com/acme/vibest"
const EMPTY = "h/tool"

const start = (key: string, more: Partial<StartRequest> = {}): StartRequest => ({
  key,
  label: key,
  fresh: false,
  places: [],
  environmentId: LOCAL,
  launched: null,
  originTab: null,
  ...more,
})

const followed = answers("followedTop", (i: { scenario: Scenario; project: string; start: StartRequest | null }) => {
  const top = followedTop(groupOf(i.scenario, i.project), i.start)

  return top === null ? null : sessionKey(top.session)
})

const close = answers("closeStartPage", (i: { scenario: Scenario; start: StartRequest | null }) => {
  const done: { readonly action: string; readonly project: string | null }[] = []

  closeStartPage(groupsOf(i.scenario), i.start, {
    setStart: () => done.push({ action: "leave the start page", project: null }),
    restore: (group) => done.push({ action: "show the sessions", project: group.key }),
    overview: (group) => done.push({ action: "show the empty project", project: group.key }),
  })

  return done
})

const afterLast = answers(
  "projectAfterLastTab",
  (i: { scenario: Scenario; shown: ShownConversation | null; spaces: readonly OpenSpace[] }) =>
    projectAfterLastTab(i.shown, groupsOf(i.scenario), i.spaces)?.key ?? null,
)

const shown = (projectKey: string, session = sessionRef(1)): ShownConversation => ({
  projectKey,
  spaceId: "space-1",
  tabId: "tab-1",
  session,
})

export const projectPage = () => [
  followed("the start page shows the session it started as soon as the session is listed", {
    scenario: "machines",
    project: VIBEST,
    start: start(VIBEST, { launched: sessionRef(4, MINI) }),
  }),
  followed("a started session that is not listed yet is not shown", {
    scenario: "machines",
    project: VIBEST,
    start: start(VIBEST, { launched: sessionRef(99) }),
  }),
  followed("the page of a project whose first session arrives goes to that session", {
    scenario: "machines",
    project: VIBEST,
    start: start(VIBEST),
  }),
  followed("a start page opened with New session stays while other sessions exist", {
    scenario: "machines",
    project: VIBEST,
    start: start(VIBEST, { fresh: true }),
  }),
  followed("the start page of one project does not follow another project", {
    scenario: "machines",
    project: VIBEST,
    start: start(EMPTY),
  }),
  close("closing the start page of a project with sessions goes back to them", {
    scenario: "machines",
    start: start(VIBEST),
  }),
  close("closing the start page of a project without sessions shows the empty project", {
    scenario: "machines",
    start: start(EMPTY),
  }),
  afterLast("the last session of the open project ended: the project stays open", {
    scenario: "machines",
    shown: shown(EMPTY),
    spaces: [{ id: "space-1", active: true, tabs: [] }],
  }),
  afterLast("the terminal of the only session is gone: its project waits for it", {
    scenario: "machines",
    shown: shown("github.com/me/vibest", sessionRef(6)),
    spaces: [],
  }),
  afterLast("a session goes on in another terminal: its project waits for it, whatever else runs there", {
    scenario: "machines",
    shown: shown(VIBEST),
    spaces: [{ id: "space-1", active: true, tabs: [{ id: "tab-2" }] }],
  }),
  afterLast("a session ended and the project has another main session: nothing is held", {
    scenario: "machines",
    shown: shown(VIBEST, sessionRef(99)),
    spaces: [],
  }),
  afterLast("the person is somewhere else: nothing is held", {
    scenario: "machines",
    shown: shown(EMPTY),
    spaces: [{ id: "space-1", active: false, tabs: [] }],
  }),
]
