import { problemOf } from "@vibest/app-api/connection-problem"
import { useGroups } from "@vibest/app-api/project-data"
import { useRouter } from "expo-router"
import { Alert, StyleSheet, View } from "react-native"

import { computerIcon, computerLook, seenAgo } from "../computer-state.ts"
import { useComputers, useWay } from "../computers.ts"
import { useEndedSessions } from "../ended.ts"
import { Icon, ICONS } from "../icon.tsx"
import { ProjectMark, StatusPill } from "../marks.tsx"
import { useNotifications } from "../notifications.tsx"
import { useNow } from "../now.ts"
import { CONNECT, projectHref } from "../routes.ts"
import { space, useTheme } from "../theme.ts"
import { Button, Coded, EmptyState, ListRow, MARK_ROW_INSET, Screen, Section, Txt } from "../ui.tsx"
import { useHome } from "../use-home.ts"
import { ADD_PROJECT } from "./projects.tsx"

const nextOf = (noProjects: boolean, noAgents: boolean) => {
  if (noProjects) return <Coded>{ADD_PROJECT}</Coded>

  return noAgents ? "No agents here yet. Open a project to start one." : undefined
}

export function ComputerScreen({ environmentId }: { environmentId: string }) {
  const theme = useTheme()
  const router = useRouter()
  const now = useNow()
  const groups = useGroups()
  const { demo, list, remove, lastAnswer } = useComputers()
  const { state, open } = useHome()
  const environment = state.environments.find((each) => each.environmentId === environmentId)
  const ended = useEndedSessions([environmentId], state)

  const hasAgent =
    state.sessions.some(({ session }) => session.environmentId === environmentId) ||
    open.some(({ ask }) => ask.environmentId === environmentId) ||
    ended.sessions.some((session) => session.state !== "archived")

  const idle = !hasAgent && !ended.loading && !ended.missing
  const paired = list.find((each) => each.id === environmentId)
  const way = useWay(environmentId)
  const { active, needsUpgrade } = useNotifications()

  if (environment === undefined) {
    return (
      <Screen>
        <EmptyState icon={ICONS.computer} title="This environment was removed" />
      </Screen>
    )
  }

  const look = computerLook(environment.status)
  const signedOut = way === "signed_out" || (environment.status === "needs_login" && paired !== undefined)
  const away = environment.status === "connected" || environment.why === look.text ? undefined : environment.why
  const why = way === "signed_out" ? problemOf({ status: 401 }, environment).message : away
  const seen = lastAnswer(environmentId)

  const projects = groups.flatMap((group) =>
    group.members.flatMap(({ environmentId: on, project }) =>
      on === environmentId ? [{ label: group.label, project: project.project }] : [],
    ),
  )

  const forget = () =>
    Alert.alert(`Remove ${environment.name}?`, "This phone signs out of it. The agents there go on working.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => {
          void remove(environmentId)
          router.back()
        },
      },
    ])

  return (
    <Screen>
      <View style={styles.head}>
        <View style={[styles.icon, { backgroundColor: theme.fill }]}>
          <Icon color={theme.foreground} name={computerIcon(environment.kind)} size={32} />
        </View>
        <Txt accessibilityRole="header" kind="title" style={styles.centered}>
          {environment.name}
        </Txt>
        <StatusPill tone={look.tone}>{look.text}</StatusPill>
        {way === "direct" ? null : <Txt kind="small">Through another environment</Txt>}
        {active && way !== "direct" ? <Txt kind="small">Connect it directly to be notified</Txt> : null}
        {active && way === "direct" && needsUpgrade(environmentId) ? (
          <Txt kind="small">Needs a newer Vibest for notifications</Txt>
        ) : null}
        {why === undefined ? null : (
          <Txt color={theme.mutedForeground} style={styles.centered}>
            <Coded>{why}</Coded>
          </Txt>
        )}
        {seen === null ? null : <Txt kind="small">Last seen {seenAgo(seen, now)}</Txt>}
        {signedOut ? <Button onPress={() => router.push(CONNECT)}>Sign in again</Button> : null}
      </View>
      <Section
        footer={environment.status === "connected" ? nextOf(projects.length === 0, idle) : undefined}
        inset={MARK_ROW_INSET}
        title="Projects"
      >
        {projects.map(({ label, project }) => (
          <ListRow
            chevron
            key={project.projectId}
            leading={<ProjectMark name={label} />}
            onPress={() => router.push(projectHref(environmentId, project.projectId))}
            subtitle={project.directory}
            title={label}
          />
        ))}
      </Section>
      {paired === undefined || demo ? null : (
        <Section>
          <ListRow onPress={forget} testID="remove-computer" title="Remove from this phone" tone="error" />
        </Section>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  head: { alignItems: "center", gap: space.sm, paddingVertical: space.lg },
  icon: { width: 72, height: 72, borderRadius: 36, alignItems: "center", justifyContent: "center" },
  centered: { textAlign: "center" },
})
