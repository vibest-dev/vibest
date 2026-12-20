import { type ProjectPlace, useMachineSections, useOpenAttention } from "@vibest/app-api/project-data"
import { useSeen } from "@vibest/app-api/seen"
import { agentInbox, firstInbox, INBOX_LABEL, type InboxGroup, inboxRank } from "@vibest/state/project-status"
import { useNavigation, useRouter } from "expo-router"
import { useEffect, useState } from "react"

import { useDisconnect } from "../connection.tsx"
import { projectHref } from "../routes.ts"
import { ListRow, Note, Screen, Section, StaleBanner, Status } from "../ui.tsx"

export const INBOX_TONE: Readonly<Record<InboxGroup, string>> = {
  "needs-you": "warning",
  done: "success",
  working: "info",
  idle: "idle",
}

export function ProjectsScreen() {
  const router = useRouter()
  const navigation = useNavigation()
  const disconnect = useDisconnect()
  const sections = useMachineSections()
  const seen = useSeen()
  const { open } = useOpenAttention()
  const [query, setQuery] = useState("")
  const asks = open.map((item) => item.ask)
  const empty = sections.every((section) => section.places.length === 0)

  useEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        placeholder: "Search projects",
        hideWhenScrolling: true,
        onChangeText: (event: { nativeEvent: { text: string } }) => setQuery(event.nativeEvent.text),
      },
    })
  }, [navigation])

  const groupOf = ({ group, member }: ProjectPlace): InboxGroup => {
    const waiting = open.some(
      (item) =>
        item.ask.projectId === member.project.project.projectId && item.ask.environmentId === member.environmentId,
    )

    const agents = group.sessions
      .filter(
        (s) =>
          s.session.environmentId === member.environmentId && s.session.projectId === member.project.project.projectId,
      )
      .map((s) => agentInbox(s, seen(s.session), asks))

    return firstInbox(waiting ? ["needs-you", ...agents] : agents)
  }

  const wanted = query.trim().toLowerCase()

  return (
    <Screen>
      <StaleBanner />
      {empty ? <Note>Projects added with vibest show up here.</Note> : null}
      {sections.map((section) => {
        if (section.places.length === 0 && section.state === null) return null

        const rows = section.places
          .filter((place) => wanted === "" || place.group.label.toLowerCase().includes(wanted))
          .map((place) => ({ place, inbox: groupOf(place) }))
          .sort(
            (a, b) => inboxRank(a.inbox) - inboxRank(b.inbox) || a.place.group.label.localeCompare(b.place.group.label),
          )

        return (
          <Section footer={section.state ?? undefined} key={section.environmentId} title={section.name}>
            {rows.map(({ place, inbox }) => {
              const projectId = place.member.project.project.projectId

              return (
                <ListRow
                  chevron
                  key={`${place.member.environmentId}:${projectId}`}
                  onPress={() => router.push(projectHref(place.member.environmentId, projectId))}
                  title={place.group.label}
                  trailing={<Status tone={INBOX_TONE[inbox]}>{INBOX_LABEL[inbox]}</Status>}
                />
              )
            })}
          </Section>
        )
      })}
      <Section>
        <ListRow onPress={disconnect} title="Disconnect" tone="destructive" />
      </Section>
    </Screen>
  )
}
