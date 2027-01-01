import { useGroups } from "@vibest/app-api/project-data"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { InboxGroup } from "@vibest/state/project-status"
import { environmentPlace, sessionKey, type VibestState } from "@vibest/state/vibest-model"
import { StyleSheet, View } from "react-native"

import { INBOX_TONE } from "../agent-row.tsx"
import { computerLook, isAway } from "../computer-state.ts"
import { useDemoExit } from "../demo-mark.tsx"
import { HeaderActions } from "../header-actions"
import { askKey, type Home, inboxOfAgent, needYou, stoppedFinishedIn } from "../home.ts"
import { useListPlace, useRowLink } from "../list-place.ts"
import { ProjectMark, StatusPill } from "../marks.tsx"
import { ProjectAgents } from "../project-agents.tsx"
import { useRefresh } from "../refresh.ts"
import { projectHref } from "../routes.ts"
import { useSearch } from "../search.ts"
import { space } from "../theme.ts"
import { EmptyState, ListRow, MARK_ROW_INSET, Screen, Section, StaleBanner } from "../ui.tsx"
import { useHome } from "../use-home.ts"

export const ADD_PROJECT = "Run `vibest` in a repository: it becomes a project and shows up here."

const PILLS: readonly { readonly inbox: InboxGroup; readonly text: (count: number) => string }[] = [
  { inbox: "needs-you", text: needYou },
  { inbox: "working", text: (count) => `${count} working` },
  { inbox: "done", text: (count) => `${count} finished` },
]

export const computersOf = (state: VibestState, group: ProjectGroup): string =>
  group.members.flatMap((member) => environmentPlace(state, member.environmentId).label ?? []).join(", ")

const environmentOf = (state: VibestState, environmentId: string) =>
  state.environments.find((each) => each.environmentId === environmentId)

const rowComputersOf = (state: VibestState, group: ProjectGroup): string =>
  group.members
    .flatMap(({ environmentId }) => {
      const { label } = environmentPlace(state, environmentId)

      if (label === null) return []

      const environment = environmentOf(state, environmentId)

      return environment !== undefined && isAway(environment)
        ? [`${label} (${computerLook(environment.status).text.toLowerCase()})`]
        : [label]
    })
    .join(", ")

const countOf = (group: ProjectGroup, home: Home, inbox: InboxGroup): number => {
  const asks = home.asks.filter((item) => item.group.key === group.key)
  const asking = new Set(asks.map(({ ask }) => askKey(ask)))
  const quiet = group.sessions.filter(({ session }) => !asking.has(sessionKey(session)))

  const count =
    quiet.filter((each) => inboxOfAgent(each) === inbox).length +
    (inbox === "done" ? stoppedFinishedIn(group, home).length : 0)

  return inbox === "needs-you" ? count + asks.length : count
}

function ProjectRow({ group, counts }: { group: ProjectGroup; counts: readonly number[] }) {
  const { state, home } = useHome()
  const { environmentId, project } = group.members[0]!
  const link = useRowLink(projectHref(environmentId, project.project.projectId))
  const total = group.sessions.length + stoppedFinishedIn(group, home).length
  const agents = total === 1 ? "1 agent" : `${total} agents`
  const pill = PILLS.find((_, i) => counts[i]! > 0)

  const allAway = group.members.every(({ environmentId: id }) => {
    const environment = environmentOf(state, id)

    return environment !== undefined && isAway(environment)
  })

  return (
    <ListRow
      {...link}
      chevron
      label={group.label}
      leading={<ProjectMark name={group.label} />}
      subtitle={[agents, rowComputersOf(state, group)].filter(Boolean).join(" · ")}
      testID={`project-${group.label}`}
      title={group.label}
      trailing={
        pill === undefined ? null : (
          <View style={styles.pills}>
            <StatusPill tone={allAway ? "idle" : INBOX_TONE[pill.inbox]}>
              {pill.text(counts[PILLS.indexOf(pill)]!)}
            </StatusPill>
          </View>
        )
      }
    />
  )
}

const FEW = 5

export function ProjectsScreen() {
  const { state, home } = useHome()
  const beside = useListPlace() !== null
  const groups = useGroups()
  const refresh = useRefresh("lists", "attention", "ended")
  const query = useSearch("Search projects", groups.length > 1)
  const wanted = query.toLowerCase()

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
      <HeaderActions demo={useDemoExit()} />
      <StaleBanner />
      {groups.length === 0 && state.note === "" ? (
        <EmptyState icon="folder" text={ADD_PROJECT} title="No projects yet" />
      ) : null}
      {groups.length > 0 && shown.length === 0 ? (
        <EmptyState icon="folder" title={`No project named “${query}”`} />
      ) : null}
      {beside ? (
        shown.map(({ group, counts }) => (
          <ProjectAgents few={FEW} group={group} key={group.key}>
            <ProjectRow counts={counts} group={group} />
          </ProjectAgents>
        ))
      ) : (
        <Section inset={MARK_ROW_INSET}>
          {shown.map(({ group, counts }) => (
            <ProjectRow counts={counts} group={group} key={group.key} />
          ))}
        </Section>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  pills: { gap: space.xs, alignItems: "flex-end" },
})
