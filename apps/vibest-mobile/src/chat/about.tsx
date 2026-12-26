import { useLive } from "@vibest/app-api/context"
import { helpersOf, type OpenTodo, todoLines, type TodoLine } from "@vibest/app-api/progress"
import { bodyOf } from "@vibest/app-api/step"
import { firstBranch } from "@vibest/state/project-focus"
import { relativeTime, shownStatus, statusLabel, type VibestSession } from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"

import { type IconName, ICONS } from "../icon.tsx"
import { HarnessIcon, harnessName, toneOf } from "../marks.tsx"
import { changesHref } from "../routes.ts"
import { Sheet } from "../sheet.tsx"
import { ICON_ROW_INSET, ListRow, MARK_ROW_INSET, RowIcon, Section, useSome } from "../ui.tsx"
import { useOpenAgent } from "./context.ts"
import { Markdown } from "./markdown.tsx"
import { usePart } from "./step.tsx"

const FEW = 8

const TODO_ICONS: Readonly<Record<TodoLine["state"], IconName>> = {
  done: ICONS.answered,
  current: ICONS.play,
  open: ICONS.open,
  canceled: ICONS.close,
}

function Todos({ todo }: { todo: OpenTodo }) {
  const { data } = usePart(todo.ref, "done")
  const body = data === undefined ? null : bodyOf(data)
  const lines = body?.type === "output" ? todoLines(body.text) : [{ state: "current" as const, text: todo.words }]

  return (
    <Section inset={ICON_ROW_INSET} title={`To-dos · ${todo.done}`}>
      {lines.map(({ state, text }, n) => (
        <ListRow key={n} leading={<RowIcon name={TODO_ICONS[state]} />} title={text} />
      ))}
    </Section>
  )
}

const statusWords = (agent: VibestSession) =>
  `${statusLabel(shownStatus(agent))} · ${relativeTime(agent.session.activeAt, Date.now())}`

export function AboutSheet({
  agent,
  task,
  todo,
  open,
  onClose,
}: {
  agent: VibestSession
  task: string | null
  todo: OpenTodo | null
  open: boolean
  onClose: () => void
}) {
  const openAgent = useOpenAgent()
  const router = useRouter()
  const { session, branch } = agent
  const sessions = useLive((state) => state.sessions)
  const near = sessions.filter((each) => each.session.environmentId === session.environmentId)
  const parent = near.filter((each) => each.session.sessionId === session.parentSessionId)
  const [helpers, more] = useSome(helpersOf(sessions, agent), FEW)

  const rows = (agents: readonly VibestSession[]) =>
    agents.map((each) => (
      <ListRow
        chevron
        key={each.session.sessionId}
        leading={<HarnessIcon harness={each.session.harness} tone={toneOf(shownStatus(each))} />}
        onPress={() => {
          onClose()
          openAgent(each.session.environmentId, each.session.sessionId)
        }}
        subtitle={statusWords(each)}
        title={each.session.title}
      />
    ))

  return (
    <Sheet onClose={onClose} open={open} tall title={session.title}>
      {todo === null ? null : <Todos todo={todo} />}
      {helpers.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Its helpers">
          {rows(helpers)}
          {more}
        </Section>
      )}
      <Section inset={MARK_ROW_INSET}>
        <ListRow
          leading={<HarnessIcon harness={session.harness} />}
          subtitle={session.agent}
          title={harnessName(session.harness)}
        />
      </Section>
      <Section title="Where it works">
        <ListRow subtitle={session.directory} title="Folder" />
        {branch === "" ? null : <ListRow subtitle={firstBranch(branch)} title="Branch" />}
        <ListRow
          chevron
          onPress={() => {
            onClose()
            router.push(changesHref(session.environmentId, session.sessionId))
          }}
          title="Changes"
        />
      </Section>
      {parent.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Started by">
          {rows(parent)}
        </Section>
      )}
      {task === null || task.trim() === "" ? null : <Markdown text={`### Task\n\n${task}`} />}
    </Sheet>
  )
}
