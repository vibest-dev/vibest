import { type ProjectPlace, useMachineSections, useOpenAttention } from "@vibest/app-api/project-data"
import { useSeen } from "@vibest/app-api/seen"
import { firstInbox, INBOX_LABEL, type InboxGroup, inboxGroup, inboxRank } from "@vibest/state/project-status"
import { shownStatus } from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"

import { useDisconnect } from "../connection.tsx"
import { projectHref } from "../routes.ts"
import { Body, Card, Ghost, Muted, Row, Screen, StaleBanner, Status } from "../ui.tsx"

export const INBOX_TONE: Readonly<Record<InboxGroup, string>> = {
  "needs-you": "warning",
  done: "success",
  working: "info",
  idle: "idle",
}

export function ProjectsScreen() {
  const router = useRouter()
  const disconnect = useDisconnect()
  const sections = useMachineSections()
  const seen = useSeen()
  const { open } = useOpenAttention()
  const empty = sections.every((section) => section.places.length === 0)

  const groupOf = ({ group, member }: ProjectPlace): InboxGroup => {
    const waiting = open.some(
      (item) =>
        item.ask.projectId === member.project.project.projectId && item.ask.environmentId === member.environmentId,
    )

    const agents = group.sessions
      .filter((s) => s.session.environmentId === member.environmentId)
      .map((s) => inboxGroup(shownStatus(s), seen(s.session)))

    return firstInbox(waiting ? ["needs-you", ...agents] : agents)
  }

  return (
    <Screen>
      <StaleBanner />
      {empty ? <Muted>Projects added with vibest show up here.</Muted> : null}
      {sections.map((section) => {
        if (section.places.length === 0 && section.state === null) return null

        const rows = section.places
          .map((place) => ({ place, inbox: groupOf(place) }))
          .sort(
            (a, b) => inboxRank(a.inbox) - inboxRank(b.inbox) || a.place.group.label.localeCompare(b.place.group.label),
          )

        return (
          <Card key={section.environmentId}>
            <Row>
              <Muted>{section.name}</Muted>
              {section.state === null ? null : <Muted>{section.state}</Muted>}
            </Row>
            {rows.map(({ place, inbox }) => {
              const projectId = place.member.project.project.projectId

              return (
                <Card
                  key={`${place.member.environmentId}:${projectId}`}
                  label={place.group.label}
                  onPress={() => router.push(projectHref(place.member.environmentId, projectId))}
                >
                  <Row>
                    <Body>{place.group.label}</Body>
                    <Status tone={INBOX_TONE[inbox]}>{INBOX_LABEL[inbox]}</Status>
                  </Row>
                </Card>
              )
            })}
          </Card>
        )
      })}
      <Ghost onPress={disconnect}>Disconnect</Ghost>
    </Screen>
  )
}
