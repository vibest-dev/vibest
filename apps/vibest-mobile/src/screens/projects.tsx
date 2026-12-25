import { useGroups } from "@vibest/app-api/project-data"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { agentInbox, type InboxGroup } from "@vibest/state/project-status"
import { environmentPlace, type VibestState } from "@vibest/state/vibest-model"
import { useNavigation, useRouter } from "expo-router"
import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"

import { INBOX_TONE } from "../agent-row.tsx"
import type { Home } from "../home.ts"
import { ICONS } from "../icon.tsx"
import { ProjectMark, StatusPill } from "../marks.tsx"
import { useRefresh } from "../refresh.ts"
import { projectHref } from "../routes.ts"
import { space } from "../theme.ts"
import { EmptyState, ListRow, Loading, MARK_ROW_INSET, Screen, Section, StaleBanner } from "../ui.tsx"
import { useHome } from "../use-home.ts"

export const ADD_PROJECT = "Run `vibest` in a repository on your computer: it becomes a project and shows up here."

const PILLS: readonly { readonly inbox: InboxGroup; readonly text: (count: number) => string }[] = [
  { inbox: "needs-you", text: (count) => `${count} for you` },
  { inbox: "working", text: (count) => `${count} working` },
  { inbox: "done", text: (count) => `${count} finished` },
]

export const computersOf = (state: VibestState, group: ProjectGroup): string =>
  group.members.flatMap((member) => environmentPlace(state, member.environmentId).label ?? []).join(", ")

const countOf = (group: ProjectGroup, home: Home, inbox: InboxGroup): number => {
  const asks = home.asks.filter((item) => item.group.key === group.key)
  const asking = new Set(asks.map(({ ask }) => ask.sessionId))
  const away = new Set(home.away.map(({ environment }) => environment.environmentId))

  const quiet = group.sessions.filter(
    ({ session }) => !asking.has(session.sessionId) && !away.has(session.environmentId),
  )

  const count = quiet.filter((each) => agentInbox(each) === inbox).length

  return inbox === "needs-you" ? count + asks.length : count
}

export function ProjectsScreen() {
  const router = useRouter()
  const navigation = useNavigation()
  const { state, home } = useHome()
  const groups = useGroups()
  const refresh = useRefresh("lists", "attention")
  const [query, setQuery] = useState("")

  useEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        placeholder: "Search projects",
        hideWhenScrolling: true,
        onChangeText: (event: { nativeEvent: { text: string } }) => setQuery(event.nativeEvent.text),
      },
    })
  }, [navigation])

  const wanted = query.trim().toLowerCase()

  const shown = groups
    .filter((group) => group.label.toLowerCase().includes(wanted))
    .map((group) => ({ group, counts: PILLS.map(({ inbox }) => countOf(group, home, inbox)) }))
    .sort(
      (a, b) =>
        Math.sign(b.counts[0]!) - Math.sign(a.counts[0]!) ||
        Math.sign(b.counts[1]!) - Math.sign(a.counts[1]!) ||
        a.group.label.localeCompare(b.group.label),
    )

  return (
    <Screen onRefresh={refresh}>
      <StaleBanner />
      {groups.length === 0 && state.note !== "" ? <Loading /> : null}
      {groups.length === 0 && state.note === "" ? (
        <EmptyState icon={ICONS.projects} text={ADD_PROJECT} title="No projects yet" />
      ) : null}
      {groups.length > 0 && shown.length === 0 ? (
        <EmptyState icon={ICONS.projects} title={`No project named “${query.trim()}”`} />
      ) : null}
      <Section inset={MARK_ROW_INSET}>
        {shown.map(({ group, counts }) => {
          const { environmentId, project } = group.members[0]!
          const agents = group.sessions.length === 1 ? "1 agent" : `${group.sessions.length} agents`
          const pill = PILLS.find((_, i) => counts[i]! > 0)

          return (
            <ListRow
              chevron
              key={group.key}
              label={group.label}
              leading={<ProjectMark name={group.label} />}
              onPress={() => router.push(projectHref(environmentId, project.project.projectId))}
              subtitle={[agents, computersOf(state, group)].filter(Boolean).join(" · ")}
              testID={`project-${group.label}`}
              title={group.label}
              trailing={
                pill === undefined ? null : (
                  <View style={styles.pills}>
                    <StatusPill tone={INBOX_TONE[pill.inbox]}>{pill.text(counts[PILLS.indexOf(pill)]!)}</StatusPill>
                  </View>
                )
              }
            />
          )
        })}
      </Section>
    </Screen>
  )
}

const styles = StyleSheet.create({
  pills: { gap: space.xs, alignItems: "flex-end" },
})
