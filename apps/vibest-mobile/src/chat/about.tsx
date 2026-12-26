import { useLive } from "@vibest/app-api/context"
import { firstBranch } from "@vibest/state/project-focus"
import { relativeTime, shownStatus, statusLabel, type VibestSession } from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"

import { HarnessIcon, harnessName, toneOf } from "../marks.tsx"
import { changesHref } from "../routes.ts"
import { Sheet } from "../sheet.tsx"
import { ListRow, MARK_ROW_INSET, Section } from "../ui.tsx"
import { useOpenAgent } from "./context.ts"
import { Markdown } from "./markdown.tsx"

const statusWords = (agent: VibestSession) =>
  `${statusLabel(shownStatus(agent))} · ${relativeTime(agent.session.activeAt, Date.now())}`

export function AboutSheet({
  agent,
  task,
  open,
  onClose,
}: {
  agent: VibestSession
  task: string | null
  open: boolean
  onClose: () => void
}) {
  const openAgent = useOpenAgent()
  const router = useRouter()
  const { session, branch } = agent
  const sessions = useLive((state) => state.sessions)
  const near = sessions.filter((each) => each.session.environmentId === session.environmentId)
  const parent = near.filter((each) => each.session.sessionId === session.parentSessionId)
  const helpers = near.filter((each) => each.session.parentSessionId === session.sessionId)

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
      {helpers.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Its helpers">
          {rows(helpers)}
        </Section>
      )}
      {task === null || task.trim() === "" ? null : <Markdown text={`### Task\n\n${task}`} />}
    </Sheet>
  )
}
