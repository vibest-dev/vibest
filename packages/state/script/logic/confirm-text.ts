import { confirmTitle, nameList } from "../../src/confirm-text.ts"
import { threadTitle, type TitledPane, type TitledTab } from "../../src/thread-title.ts"
import { answers } from "./case.ts"

const title = answers("confirmTitle", (i: { verb: string; name: string }) => confirmTitle(i.verb, i.name))

const list = answers("nameList", (i: { names: readonly string[] }) => nameList(i.names))

const thread = answers("threadTitle", (i: { tab: TitledTab; panes: readonly TitledPane[] }) =>
  threadTitle(i.tab, i.panes),
)

const tab: TitledTab = { index: 2, name: "2", named: false }
const shell = { key: "shell", name: "zsh", agent: false }
const claude = { key: "claude", name: "Claude Code", agent: true }

export const confirmText = () => [
  title("a short name is asked about whole", { verb: "Stop", name: "Review docs" }),
  title("a long name is cut to one line", { verb: "Stop", name: "a".repeat(60) }),
  title("a wide character takes the room of two", {
    verb: "Stop",
    name: "巡检发信身份会话（勿归档）：你是 cloudide1 上 abao",
  }),
  list("the same name is written once with its count", { names: ["monitor", "monitor", "monitor"] }),
  list("at most four names, then how many more", { names: ["a", "b", "b", "c", "d", "e", "f"] }),
  list("fewer when they do not fit on a line", {
    names: ["任务1：检查发布流程并修复失败的测试用例", "任务2：检查发布流程并修复失败的测试用例"],
  }),
  thread("a tab someone named keeps its name", {
    tab: { ...tab, name: "fix login", named: true },
    panes: [{ terminal: "t1", title: "vim", program: shell }],
  }),
  thread("an agent's tab is named after what the agent says it does", {
    tab,
    panes: [
      { terminal: "t1", title: "logs", program: shell },
      { terminal: "t2", title: "✳ Refactor auth", program: claude },
    ],
  }),
  thread("a folder is no title, so the agent is named", {
    tab,
    panes: [{ terminal: "t1", title: "~/src/app", program: claude }],
  }),
  thread("a plain terminal has its place in the space", {
    tab,
    panes: [{ terminal: "t1", title: "me@mac: ~", program: shell }],
  }),
]
