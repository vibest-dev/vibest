import {
  firstPick,
  releaseAction,
  spaceCard,
  stepPick,
  switcherCard,
  switcherCards,
  type SwitcherSpace,
} from "../../src/switcher.ts"
import type { SessionReply } from "../../src/vibest-model.ts"
import { answers } from "./case.ts"
import { groupOf, groupsOf, type Scenario, sessionRef } from "./scenario.ts"

const order = answers(
  "switcherCards",
  (i: { scenario: Scenario; spaces: readonly SwitcherSpace[]; recent: readonly string[] }) =>
    switcherCards(groupsOf(i.scenario), i.spaces, i.recent, []).map((card) => card.key),
)

const project = answers(
  "switcherCard",
  (i: { scenario: Scenario; project: string; replies: readonly SessionReply[] }) =>
    switcherCard(groupOf(i.scenario, i.project), i.replies),
)

const space = answers("spaceCard", (i: { space: SwitcherSpace }) => spaceCard(i.space))

const first = answers("firstPick", (i: { keys: readonly string[]; current: string | null; back: boolean }) =>
  firstPick(i.keys, i.current, i.back),
)

const step = answers("stepPick", (i: { pick: number; count: number; by: number }) => stepPick(i.pick, i.count, i.by))

const release = answers(
  "releaseAction",
  (i: { control: boolean; windowActive: boolean; seenActive: boolean; leftWindow: boolean }) =>
    releaseAction(i.control, i.windowActive, i.seenActive, i.leftWindow),
)

const VIBEST = "github.com/acme/vibest"

const memory: SwitcherSpace = {
  id: "mini-hc/sp1",
  name: "memory",
  machine: "mini-hc",
  branch: "main",
  tabs: [{ status: "working" }, { status: "done" }, { status: null }],
}

const keys = ["a", "b", "c", "d"]

export const switcher = () => [
  order("projects in the order of the sidebar, then spaces, while nothing was opened yet", {
    scenario: "machines",
    spaces: [memory],
    recent: [],
  }),
  order("what was opened last comes first; a project that is gone is skipped", {
    scenario: "machines",
    spaces: [memory],
    recent: ["mini-hc/sp1", "gone", "github.com/me/vibest"],
  }),
  order("without spaces only the projects are there", {
    scenario: "machines",
    spaces: [],
    recent: ["gone", "github.com/me/vibest"],
  }),
  project("a project says where it is, how many agents work, wait or rest, its newest session and its newest answer", {
    scenario: "machines",
    project: VIBEST,
    replies: [
      { ...sessionRef(1), reply: { id: "a", created: 1, reply: "old" } },
      { ...sessionRef(2), reply: { id: "b", created: 2, reply: "\n one\ntwo\n\nthree\nfour" } },
      { ...sessionRef(6), reply: { id: "c", created: 3, reply: "another project" } },
    ],
  }),
  project("a project without sessions", { scenario: "machines", project: "h/tool", replies: [] }),
  space("a space says where it is, its agents and its branch", { space: memory }),
  space("a space of this machine", { space: { ...memory, id: "sp1", machine: null } }),
  first("a quick Ctrl+Tab goes back to the place before this one", { keys, current: "a", back: false }),
  first("from a place that is not in the list to the one used last", { keys, current: "elsewhere", back: false }),
  first("Ctrl+Shift+Tab starts at the end", { keys, current: "a", back: true }),
  step("after the last card comes the first", { pick: 3, count: 4, by: 1 }),
  step("before the first card comes the last", { pick: 0, count: 4, by: -1 }),
  release("letting go of Ctrl opens the card", {
    control: false,
    windowActive: true,
    seenActive: true,
    leftWindow: false,
  }),
  release("while Ctrl is down the switcher stays", {
    control: true,
    windowActive: true,
    seenActive: true,
    leftWindow: false,
  }),
  release("leaving the window closes it without opening anything", {
    control: true,
    windowActive: false,
    seenActive: true,
    leftWindow: false,
  }),
]
