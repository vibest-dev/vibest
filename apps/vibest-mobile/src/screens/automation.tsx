import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { VibestAutomation } from "@vibest/app-api/api"
import { useApp, useLive } from "@vibest/app-api/context"
import { useAutomations, useDisconnected, useGroups, usePause } from "@vibest/app-api/project-data"
import { automationsKey } from "@vibest/app-api/queries"
import { projectFinder } from "@vibest/state/attention"
import {
  ago,
  automationNow,
  automationSections,
  creatorOf,
  fenced,
  hasFailed,
  type HubAutomation,
  runCounts,
  STATUS_TEXT,
  targetText,
  triggerLabel,
  triggerWithZone,
} from "@vibest/state/automations"
import { useNavigation, useRouter } from "expo-router"
import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"

import { Markdown } from "../chat/markdown.tsx"
import { ICONS } from "../icon.tsx"
import { ProjectMark, StatusPill } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { useNow } from "../now.ts"
import { useRefresh } from "../refresh.ts"
import { automationHref } from "../routes.ts"
import { space, type ToneName } from "../theme.ts"
import { Body, Button, EmptyState, ListRow, MARK_ROW_INSET, Screen, Section, StaleBanner, Title } from "../ui.tsx"

const FEW = 3

const toneOf = (automation: HubAutomation, now: number): ToneName => {
  if (hasFailed(automation, now)) return "error"

  return automation.status === "active" ? "working" : "idle"
}

function AutomationRow({ item, project, now }: { item: HubAutomation; project: string; now: number }) {
  const router = useRouter()
  const away = useDisconnected(item.environmentId)

  return (
    <ListRow
      chevron
      label={item.name}
      leading={<ProjectMark name={project} />}
      onPress={() => router.push(automationHref(item.environmentId, item.automationId))}
      subtitle={`${triggerLabel(item.trigger)}\n${away ? project : `${automationNow(item, now)} · ${project}`}`}
      testID={`automation-${item.name}`}
      title={item.name}
      trailing={!away && hasFailed(item, now) ? <StatusPill tone="error">Failed</StatusPill> : null}
    />
  )
}

export function AutomationList() {
  const { loading, missing, automations } = useAutomations()
  const unknown = useLive((state) => state.note !== "" && state.projects.length === 0)
  const projectOf = projectFinder(useGroups())
  const refresh = useRefresh("automations")
  const now = useNow()
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  return (
    <Screen onRefresh={refresh}>
      <StaleBanner />
      {automations.length === 0 ? (
        <Nothing icon={ICONS.automation} loading={loading} missing={missing || unknown} what="Automations">
          <EmptyState
            icon={ICONS.automation}
            text="Scheduled and event automations agents create show up here."
            title="No automations yet"
          />
        </Nothing>
      ) : null}
      {automationSections(automations, now).map(({ title, shown, items }) => {
        const some = open.has(title) ? items : items.slice(0, Math.max(shown, FEW))

        return (
          <Section inset={MARK_ROW_INSET} key={title} title={title}>
            {some.map((item) => (
              <AutomationRow
                item={item}
                key={`${item.environmentId}:${item.automationId}`}
                now={now}
                project={projectOf(item)?.label ?? ""}
              />
            ))}
            {some.length === items.length ? null : (
              <ListRow
                onPress={() => setOpen(new Set([...open, title]))}
                title={`Show ${items.length - some.length} more`}
              />
            )}
          </Section>
        )
      })}
    </Screen>
  )
}

function Actions({ item }: { item: VibestAutomation }) {
  const { api, notify } = useApp()
  const queryClient = useQueryClient()
  const pause = usePause()
  const { automationId, environmentId, status } = item
  const active = status === "active"

  const run = useMutation({
    mutationFn: () => api.runAutomation({ automationId, environmentId }),
    onSuccess: () => {
      notify.done("Automation started")
      void queryClient.invalidateQueries({ queryKey: automationsKey(environmentId) })
    },
    onError: (error) => notify.failed("Couldn't run the automation", error),
  })

  return (
    <View style={styles.actions}>
      <View style={styles.action}>
        <Button busy={run.isPending} icon={ICONS.play} onPress={() => run.mutate()} testID="run-now">
          Run now
        </Button>
      </View>
      <View style={styles.action}>
        <Button
          busy={pause.isPending}
          icon={active ? ICONS.pause : ICONS.play}
          kind="secondary"
          onPress={() => pause.mutate({ automationId, environmentId, paused: active })}
        >
          {active ? "Pause" : "Resume"}
        </Button>
      </View>
    </View>
  )
}

export function AutomationDetail({ automationId, environmentId }: { automationId: string; environmentId: string }) {
  const navigation = useNavigation()
  const { loading, missing, automations } = useAutomations()
  const groups = useGroups()
  const away = useDisconnected(environmentId)
  const refresh = useRefresh("automations")
  const now = useNow()
  const item = automations.find((a) => a.automationId === automationId && a.environmentId === environmentId)
  const name = item?.name

  useEffect(() => {
    if (name !== undefined) navigation.setOptions({ title: "" })
  }, [navigation, name])

  if (item === undefined) {
    return (
      <Screen>
        <StaleBanner environmentId={environmentId} />
        <Nothing
          computers={[environmentId]}
          icon={ICONS.automation}
          loading={loading}
          missing={missing && away}
          what="This automation"
        >
          <EmptyState icon={ICONS.automation} text="It does not exist, or it was removed." title="No automation here" />
        </Nothing>
      </Screen>
    )
  }

  const group = projectFinder(groups)(item)
  const target = targetText(item, creatorOf(item, group))

  return (
    <Screen onRefresh={refresh}>
      <StaleBanner environmentId={environmentId} />
      <Title>{item.name}</Title>
      {item.status === "done" || away ? null : <Actions item={item} />}
      <Section>
        <ListRow
          title="Status"
          trailing={<StatusPill tone={toneOf(item, now)}>{STATUS_TEXT.get(item.status) ?? item.status}</StatusPill>}
        />
        <ListRow subtitle={triggerWithZone(item)} title="Runs" />
        {away ? null : <ListRow subtitle={automationNow(item, now)} title="Now" />}
        {item.lastRunAt === undefined ? null : (
          <ListRow subtitle={`${ago(item.lastRunAt, now)} · ${runCounts(item)}`} title="Last run" />
        )}
        {target === null ? null : <ListRow subtitle={target} title="Sends" />}
        {group === null ? null : <ListRow subtitle={group.label} title="Project" />}
      </Section>
      <Section title={item.action.type === "prompt" ? "Prompt" : "Code"}>
        <View style={styles.block}>
          <Markdown text={item.action.type === "prompt" ? item.action.prompt : fenced(item.action.code, "js")} />
        </View>
      </Section>
      {item.lastOutput === undefined ? null : (
        <Section title="Last output">
          <View style={styles.block}>
            <Body>{item.lastOutput}</Body>
          </View>
        </Section>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: space.lg, paddingVertical: space.md },
  actions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1 },
})
