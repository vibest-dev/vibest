import { type ProjectPlace, useGroup, useOpenAttention, useProjectData } from "@vibest/app-api/project-data"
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
import { Body, Card, Muted, Row, Screen, Segment, StaleBanner, Status, Title } from "../ui.tsx"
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

  if (data.loading) return <Muted>Loading…</Muted>

  return (
    <>
      {waitsForYou(data.focus.status) ? <Body>{data.focus.headline}</Body> : <Muted>{data.focus.headline}</Muted>}
      {data.focus.needsYou.map((item) => (
        <Card
          key={item.id}
          label={item.title}
          onPress={() => {
            if (item.kind === "issue") onIssue(item.id)
            else if (item.session) onAgent(item.session)
          }}
        >
          <Body>{item.title}</Body>
          {item.detail === "" ? null : <Muted>{item.detail}</Muted>}
        </Card>
      ))}
      {data.focus.toReview.map((item) => (
        <Card key={item.id} label={item.title} onPress={() => onIssue(item.id)}>
          <Body>{item.title}</Body>
          {item.detail === "" ? null : <Muted>{item.detail}</Muted>}
        </Card>
      ))}
      <Muted>
        {data.focus.working.length > 0 ? `${data.focus.working.length} working` : ""}
        {data.focus.working.length > 0 && openIssueCount(data.issues) > 0 ? " · " : ""}
        {openIssueCount(data.issues) > 0
          ? openIssueCount(data.issues) === 1
            ? "1 open issue"
            : `${openIssueCount(data.issues)} open issues`
          : ""}
      </Muted>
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

  if (list.length === 0) return <Muted>Agents started in this project show up here.</Muted>

  return (
    <>
      {list.map(({ card, inbox }) => {
        const s = card.session
        const reply = latestReply(s.session)
        const branch = firstBranch(s.branch)

        return (
          <Card key={s.session.sessionId} label={s.session.title} onPress={() => onAgent(s)}>
            <Row>
              <Body>{s.session.title}</Body>
              <Status tone={INBOX_TONE[inbox]}>{INBOX_LABEL[inbox]}</Status>
            </Row>
            <Muted>
              {s.session.harness}
              {card.role === null ? "" : ` · ${card.role}`}
              {` · ${relativeTime(s.session.activeAt, now)}`}
            </Muted>
            {branch === "" ? null : <Muted>{branch}</Muted>}
            {reply === null ? null : <Muted>{snippet(reply)}</Muted>}
          </Card>
        )
      })}
    </>
  )
}

function Issues({ place, onIssue }: { place: ProjectPlace; onIssue: (issueId: string) => void }) {
  const { issues, loading } = useProjectData(place)

  if (loading) return <Muted>Loading…</Muted>

  if (issues.length === 0) return <Muted>Issues filed in this project show up here.</Muted>

  const sections = ISSUE_ORDER.map((status) => ({
    status,
    issues: issues.filter((issue) => issue.status === status),
  })).filter((section) => section.issues.length > 0)

  const open = sections.filter((section) => !isClosedIssue(section.status))
  const closed = sections.filter((section) => isClosedIssue(section.status)).flatMap((section) => section.issues)

  const rows = (list: readonly VibestIssue[]) =>
    list.map((issue) => (
      <Card key={issue.issueId} label={issue.title} onPress={() => onIssue(issue.issueId)}>
        <Row>
          <Muted>I-{issue.number}</Muted>
          <Body>{issue.title}</Body>
        </Row>
        <Muted>{issueLabel(issue.status)}</Muted>
      </Card>
    ))

  return (
    <>
      {open.map((section) => (
        <Card key={section.status}>
          <Muted>
            {issueLabel(section.status)} {section.issues.length}
          </Muted>
          {rows(section.issues)}
        </Card>
      ))}
      {closed.length === 0 ? null : (
        <Card>
          <Muted>{closed.length} closed</Muted>
          {rows(closed)}
        </Card>
      )}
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
        <Title>Not found</Title>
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
