import { useLive } from "@vibest/app-api/context"
import { useGroups } from "@vibest/app-api/project-data"
import { ago } from "@vibest/state/automations"
import { useNavigation, useRouter } from "expo-router"
import { useEffect } from "react"
import { Alert, StyleSheet, View } from "react-native"

import { computerIcon, computerLook } from "../computer-state.ts"
import { useComputers } from "../computers.ts"
import { Icon, ICONS } from "../icon.tsx"
import { ProjectMark, StatusPill } from "../marks.tsx"
import { useNow } from "../now.ts"
import { CONNECT, projectHref } from "../routes.ts"
import { space, useTheme } from "../theme.ts"
import { Button, Coded, EmptyState, ListRow, MARK_ROW_INSET, Screen, Section, Txt } from "../ui.tsx"
import { ADD_PROJECT } from "./projects.tsx"

const nextOf = (noProjects: boolean, noAgents: boolean) => {
  if (noProjects) return <Coded>{ADD_PROJECT}</Coded>

  return noAgents ? "No agents here yet. Open a project to start one." : undefined
}

export function ComputerScreen({ environmentId }: { environmentId: string }) {
  const theme = useTheme()
  const router = useRouter()
  const navigation = useNavigation()
  const now = useNow()
  const groups = useGroups()
  const { demo, list, remove, lastAnswer } = useComputers()
  const environment = useLive((state) => state.environments.find((each) => each.environmentId === environmentId))
  const idle = useLive((state) => state.sessions.every(({ session }) => session.environmentId !== environmentId))
  const paired = list.find((each) => each.id === environmentId)

  useEffect(() => navigation.setOptions({ title: "" }), [navigation])

  if (environment === undefined) {
    return (
      <Screen>
        <EmptyState icon={ICONS.computer} title="This computer was removed" />
      </Screen>
    )
  }

  const look = computerLook(environment.status)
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
        {environment.status === "connected" || environment.why === undefined || environment.why === look.text ? null : (
          <Txt color={theme.mutedForeground} kind="subhead" style={styles.centered}>
            <Coded>{environment.why}</Coded>
          </Txt>
        )}
        {seen === null ? null : (
          <Txt color={theme.mutedForeground} kind="footnote">
            Last seen {ago(seen, now)}
          </Txt>
        )}
        {environment.status === "needs_login" && paired !== undefined ? (
          <Button onPress={() => router.push(CONNECT)}>Sign in again</Button>
        ) : null}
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
          <ListRow onPress={forget} testID="remove-computer" title="Remove from this phone" tone="destructive" />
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
