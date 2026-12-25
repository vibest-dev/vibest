import { useLive } from "@vibest/app-api/context"
import { useGroups, useOpenAttention } from "@vibest/app-api/project-data"
import type { OpenAsk } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { agentInbox, type InboxGroup } from "@vibest/state/project-status"
import { environmentPlace, type VibestState } from "@vibest/state/vibest-model"
import { useNavigation, useRouter } from "expo-router"
import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"

import { INBOX_TONE } from "../agent-row.tsx"
import { ICONS } from "../icon.tsx"
import { ProjectMark, StatusPill } from "../marks.tsx"
import { useRefresh } from "../refresh.ts"
import { projectHref } from "../routes.ts"
import { space, useTheme } from "../theme.ts"
import { EmptyState, ListRow, Loading, MARK_ROW_INSET, Screen, Section, StaleBanner, Txt } from "../ui.tsx"

export const ADD_PROJECT = "Run `vibest` in a repository on your computer: it becomes a project and shows up here."

const PILLS: readonly { readonly inbox: InboxGroup; readonly text: (count: number) => string }[] = [
  { inbox: "needs-you", text: (count) => `${count} for you` },
  { inbox: "working", text: (count) => `${count} working` },
  { inbox: "done", text: (count) => `${count} finished` },
]

export const computersOf = (state: VibestState, group: ProjectGroup): string =>
  group.members.flatMap((member) => environmentPlace(state, member.environmentId).label ?? []).join(", ")

const countOf = (group: ProjectGroup, open: readonly OpenAsk[], inbox: InboxGroup): number => {
  const asks = open.filter((item) => item.group.key === group.key)
  const asking = new Set(asks.map(({ ask }) => ask.sessionId))
  const quiet = group.sessions.filter(({ session }) => !asking.has(session.sessionId))
  const count = quiet.filter((each) => agentInbox(each) === inbox).length

  return inbox === "needs-you" ? count + asks.length : count
}

export function ProjectsScreen() {
  const theme = useTheme()
  const router = useRouter()
  const navigation = useNavigation()
  const state = useLive((each) => each)
  const groups = useGroups()
  const { open } = useOpenAttention()
  const refresh = useRefresh()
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
    .map((group) => ({ group, counts: PILLS.map(({ inbox }) => countOf(group, open, inbox)) }))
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
          const agents = group.sessions.length

          const pill = PILLS.find((_, i) => counts[i]! > 0)
          const place = computersOf(state, group)

          return (
            <ListRow
              chevron
              key={group.key}
              label={group.label}
              leading={<ProjectMark name={group.label} />}
              onPress={() => router.push(projectHref(environmentId, project.project.projectId))}
              testID={`project-${group.label}`}
              title={group.label}
              trailing={
                pill === undefined ? null : (
                  <View style={styles.pills}>
                    <StatusPill tone={INBOX_TONE[pill.inbox]}>{pill.text(counts[PILLS.indexOf(pill)]!)}</StatusPill>
                  </View>
                )
              }
            >
              <View style={styles.facts}>
                {place === "" ? null : (
                  <Txt color={theme.mutedForeground} kind="subhead" numberOfLines={1} style={styles.place}>
                    {place}
                  </Txt>
                )}
                <Txt color={theme.mutedForeground} kind="subhead">
                  {place === "" ? "" : " · "}
                  {agents === 1 ? "1 agent" : `${agents} agents`}
                </Txt>
              </View>
            </ListRow>
          )
        })}
      </Section>
    </Screen>
  )
}

const styles = StyleSheet.create({
  pills: { gap: space.xs, alignItems: "flex-end" },
  facts: { flexDirection: "row" },
  place: { flexShrink: 1 },
})
