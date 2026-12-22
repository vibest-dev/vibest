import {
  type ProjectPlace,
  useDisconnected,
  useGroup,
  useOpenAttention,
  useProjectData,
} from "@vibest/app-api/project-data"
import { useSeen } from "@vibest/app-api/seen"
import {
  firstBranch,
  isClosedIssue,
  ISSUE_ORDER,
  issueLabel,
  openIssueCount,
  waitsForYou,
  type VibestIssue,
} from "@vibest/state/project-focus"
import { agentInbox, INBOX_LABEL, inboxRank } from "@vibest/state/project-status"
import { relativeTime, type VibestSession } from "@vibest/state/vibest-model"
import { useNavigation, useRouter } from "expo-router"
import { useEffect, useState } from "react"

import { agentHref, issueHref } from "../routes.ts"
import { ListRow, Muted, Note, Screen, Section, Segment, StaleBanner, Status } from "../ui.tsx"
import { INBOX_TONE } from "./projects.tsx"

const SNIPPET = 160

const snippet = (text: string): string => {
  const line = text.replace(/\s+/g, " ").trim()

  return line.length > SNIPPET ? `${line.slice(0, SNIPPET - 1)}…` : line
}

const latestReply = (session: VibestSession["session"]): string | null => {
  const last = session.execution

  return last !== null && last.summary.trim() !== "" ? last.summary : null
}

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "agents", label: "Agents" },
  { id: "issues", label: "Issues" },
]

function Overview({
  place,
  onIssue,
  onAgent,
}: {
  place: ProjectPlace
  onIssue: (id: string) => void
  onAgent: (session: VibestSession) => void
}) {
  const data = useProjectData(place)
  const disconnected = useDisconnected(place.member.environmentId)

  if (data.loading) return <Note>Loading…</Note>

  const open = openIssueCount(data.issues)

  const counts = [
    ...(data.focus.working.length > 0 ? [`${data.focus.working.length} working`] : []),
    ...(open > 0 ? [open === 1 ? "1 open issue" : `${open} open issues`] : []),
  ].join(" · ")

  return (
    <>
      <Section footer={counts === "" ? undefined : counts} title={data.focus.headline}>
        {data.focus.needsYou.map((item) => {
          const unanswerable = disconnected && item.kind === "attention"

          return (
            <ListRow
              chevron
              key={item.id}
              onPress={() => {
                if (item.kind === "issue") onIssue(item.id)
                else if (item.session) onAgent(item.session)
              }}
              subtitle={unanswerable ? ["disconnected", item.detail].filter(Boolean).join(" · ") : item.detail}
              title={item.title}
              tone={unanswerable ? "idle" : waitsForYou(data.focus.status) ? "warning" : undefined}
            />
          )
        })}
      </Section>
      {data.focus.toReview.length === 0 ? null : (
        <Section title="To review">
          {data.focus.toReview.map((item) => (
            <ListRow chevron key={item.id} onPress={() => onIssue(item.id)} subtitle={item.detail} title={item.title} />
          ))}
        </Section>
      )}
    </>
  )
}

function Agents({ place, onAgent }: { place: ProjectPlace; onAgent: (session: VibestSession) => void }) {
  const { cards } = useProjectData(place)
  const seen = useSeen()
  const asks = useOpenAttention().open.map((item) => item.ask)
  const now = Date.now()

  const list = [...cards.active, ...cards.finished]
    .map((card) => ({ card, inbox: agentInbox(card.session, seen(card.session.session), asks) }))
    .sort(
      (a, b) =>
        inboxRank(a.inbox) - inboxRank(b.inbox) ||
        (b.card.session.session.activeAt ?? 0) - (a.card.session.session.activeAt ?? 0),
    )

  if (list.length === 0) return <Note>Agents started in this project show up here.</Note>

  return (
    <Section>
      {list.map(({ card, inbox }) => {
        const s = card.session
        const reply = latestReply(s.session)
        const branch = firstBranch(s.branch)

        const facts = [
          s.session.harness,
          ...(card.role === null ? [] : [card.role]),
          relativeTime(s.session.activeAt, now),
          ...(branch === "" ? [] : [branch]),
        ].join(" · ")

        return (
          <ListRow
            chevron
            key={s.session.sessionId}
            onPress={() => onAgent(s)}
            subtitle={facts}
            title={s.session.title}
            trailing={<Status tone={INBOX_TONE[inbox]}>{INBOX_LABEL[inbox]}</Status>}
          >
            {reply === null ? null : <Muted>{snippet(reply)}</Muted>}
          </ListRow>
        )
      })}
    </Section>
  )
}

function Issues({ place, onIssue }: { place: ProjectPlace; onIssue: (issueId: string) => void }) {
  const { issues, loading } = useProjectData(place)

  if (loading) return <Note>Loading…</Note>

  if (issues.length === 0) return <Note>Issues filed in this project show up here.</Note>

  const sections = ISSUE_ORDER.map((status) => ({
    status,
    issues: issues.filter((issue) => issue.status === status),
  })).filter((section) => section.issues.length > 0)

  const open = sections.filter((section) => !isClosedIssue(section.status))
  const closed = sections.filter((section) => isClosedIssue(section.status)).flatMap((section) => section.issues)

  const rows = (list: readonly VibestIssue[]) =>
    list.map((issue) => (
      <ListRow
        chevron
        key={issue.issueId}
        label={issue.title}
        onPress={() => onIssue(issue.issueId)}
        subtitle={issueLabel(issue.status)}
        title={`I-${issue.number}  ${issue.title}`}
      />
    ))

  return (
    <>
      {open.map((section) => (
        <Section key={section.status} title={`${issueLabel(section.status)} · ${section.issues.length}`}>
          {rows(section.issues)}
        </Section>
      ))}
      {closed.length === 0 ? null : <Section title={`${closed.length} closed`}>{rows(closed)}</Section>}
    </>
  )
}

export function ProjectScreen({ projectId, environmentId }: { projectId: string; environmentId: string }) {
  const router = useRouter()
  const navigation = useNavigation()
  const found = useGroup(projectId, environmentId)
  const [tab, setTab] = useState("overview")
  const label = found?.group.label

  useEffect(() => {
    if (label !== undefined) navigation.setOptions({ title: label })
  }, [navigation, label])

  if (!found) {
    return (
      <Screen>
        <StaleBanner />
        <Note>Not found</Note>
      </Screen>
    )
  }

  const openAgent = ({ session }: VibestSession) =>
    router.push(agentHref(session.environmentId, session.projectId, session.sessionId))

  const openIssue = (issueId: string) => router.push(issueHref(environmentId, projectId, issueId))

  return (
    <Screen>
      <StaleBanner />
      <Segment onChange={setTab} options={TABS} value={tab} />
      {tab === "overview" ? <Overview onAgent={openAgent} onIssue={openIssue} place={found} /> : null}
      {tab === "agents" ? <Agents onAgent={openAgent} place={found} /> : null}
      {tab === "issues" ? <Issues onIssue={openIssue} place={found} /> : null}
    </Screen>
  )
}
