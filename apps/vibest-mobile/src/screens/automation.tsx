import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { VibestAutomation } from "@vibest/app-api/api"
import { useApp } from "@vibest/app-api/context"
import { useAutomations, useGroups, usePause } from "@vibest/app-api/project-data"
import { automationsKey } from "@vibest/app-api/queries"
import type { Automation } from "@vibest/schema/automation"
import { relativeTime } from "@vibest/state/vibest-model"
import { useNavigation, useRouter } from "expo-router"
import { useEffect } from "react"
import { StyleSheet, View } from "react-native"

import { automationHref } from "../routes.ts"
import { Body, Ghost, ListRow, Note, Screen, Section, StaleBanner, Status, success } from "../ui.tsx"

const since = (span: string) => (span === "now" ? "just now" : `${span} ago`)

const until = (span: string) => (span === "now" ? "due now" : `in ${span}`)

export const triggerText = (trigger: typeof Automation.Trigger.Encoded): string => {
  switch (trigger.type) {
    case "at":
      return `at ${trigger.at}`
    case "every":
      return `every ${trigger.every}`
    case "cron":
      return `cron ${trigger.cron}`
    case "event":
      return `on ${trigger.server} ${trigger.event}`
  }
}

const runs = (count: number): string => (count === 1 ? "1 run" : `${count} runs`)

const AUTOMATION_TONE = { active: "info", paused: "warning", done: undefined } as const

function AutomationCard({
  item,
  project,
  now,
  onOpen,
}: {
  item: VibestAutomation
  project: string | null
  now: number
  onOpen: () => void
}) {
  const pause = usePause()

  const facts = [
    triggerText(item.trigger),
    runs(item.runCount),
    ...(item.lastOutcome === undefined ? [] : [`last ${item.lastOutcome}`]),
    ...(item.nextDueAt === undefined || item.status !== "active"
      ? []
      : [`next ${until(relativeTime(now, item.nextDueAt))}`]),
  ]

  return (
    <ListRow
      chevron
      onPress={onOpen}
      subtitle={[...(project === null ? [] : [project]), facts.join(" · ")].join("\n")}
      title={item.name}
      trailing={
        <View style={styles.trailing}>
          <Status tone={AUTOMATION_TONE[item.status]}>{item.status}</Status>
          {item.status === "done" ? null : (
            <Ghost
              disabled={pause.isPending}
              onPress={() =>
                pause.mutate({
                  automationId: item.automationId,
                  environmentId: item.environmentId,
                  paused: item.status === "active",
                })
              }
            >
              {item.status === "active" ? "Pause" : "Resume"}
            </Ghost>
          )}
        </View>
      }
    />
  )
}

export function AutomationList() {
  const router = useRouter()
  const { loading, automations } = useAutomations()
  const groups = useGroups()
  const now = Date.now()

  const projectOf = (item: VibestAutomation): string | null =>
    groups.find((g) =>
      g.members.some((m) => m.environmentId === item.environmentId && m.project.project.projectId === item.projectId),
    )?.label ?? null

  return (
    <Screen>
      <StaleBanner />
      {loading ? <Note>Loading…</Note> : null}
      {!loading && automations.length === 0 ? (
        <Note>Scheduled and event automations agents create show up here.</Note>
      ) : null}
      <Section>
        {automations.map((item) => (
          <AutomationCard
            item={item}
            key={`${item.environmentId}:${item.automationId}`}
            now={now}
            onOpen={() => router.push(automationHref(item.environmentId, item.automationId))}
            project={projectOf(item)}
          />
        ))}
      </Section>
    </Screen>
  )
}

export function AutomationDetail({ automationId, environmentId }: { automationId: string; environmentId: string }) {
  const { api } = useApp()
  const router = useRouter()
  const navigation = useNavigation()
  const queryClient = useQueryClient()
  const groups = useGroups()
  const pause = usePause()
  const { loading, automations } = useAutomations()
  const item = automations.find((a) => a.automationId === automationId && a.environmentId === environmentId)
  const name = item?.name

  useEffect(() => {
    if (name !== undefined) navigation.setOptions({ title: name })
  }, [navigation, name])

  const runNow = useMutation({
    mutationFn: () => api.runAutomation({ automationId, environmentId }),
    onSuccess: () => {
      success()
      void queryClient.invalidateQueries({ queryKey: automationsKey(environmentId) })
    },
  })

  if (loading) {
    return (
      <Screen>
        <Note>Loading…</Note>
      </Screen>
    )
  }

  if (!item) {
    return (
      <Screen>
        <Note>This automation does not exist, or it was removed.</Note>
        <Ghost onPress={() => router.back()}>Back</Ghost>
      </Screen>
    )
  }

  const now = Date.now()

  const titleOf = (sessionId: string) =>
    groups
      .flatMap((g) => g.sessions)
      .find((s) => s.session.sessionId === sessionId && s.session.environmentId === item.environmentId)?.session
      .title ?? sessionId

  const project = groups.find((g) =>
    g.members.some((m) => m.environmentId === item.environmentId && m.project.project.projectId === item.projectId),
  )?.label

  const target =
    item.invalidTarget ??
    (item.target === undefined
      ? "No target: the result is kept"
      : item.target.type === "send"
        ? `Sends to ${titleOf(item.target.sessionId)}`
        : `Starts a ${item.target.agent} agent`)

  return (
    <Screen>
      <StaleBanner />
      <Section footer={project}>
        <ListRow detail={item.status} title="Status" />
        <ListRow detail={triggerText(item.trigger)} title="Trigger" />
        <ListRow subtitle={target} title="Target" />
        <ListRow detail={`${item.runCount}${item.failures > 0 ? `, ${item.failures} failed` : ""}`} title="Runs" />
        {item.lastRunAt === undefined ? null : (
          <ListRow
            detail={`${since(relativeTime(item.lastRunAt, now))}${item.lastOutcome === undefined ? "" : `, ${item.lastOutcome}`}`}
            title="Last run"
          />
        )}
        {item.nextDueAt === undefined || item.status !== "active" ? null : (
          <ListRow detail={until(relativeTime(now, item.nextDueAt))} title="Next run" />
        )}
      </Section>
      {item.status === "done" ? null : (
        <Section>
          <ListRow disabled={runNow.isPending} onPress={() => runNow.mutate()} title="Run now" tone="tint" />
          <ListRow
            disabled={pause.isPending}
            onPress={() => pause.mutate({ automationId, environmentId, paused: item.status === "active" })}
            title={item.status === "active" ? "Pause" : "Resume"}
            tone="tint"
          />
        </Section>
      )}
      <Section title={item.action.type === "prompt" ? "Prompt" : "Code"}>
        <View style={styles.block}>
          <Body>{item.action.type === "prompt" ? item.action.prompt : item.action.code}</Body>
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
  trailing: { alignItems: "flex-end" },
  block: { paddingHorizontal: 16, paddingVertical: 11 },
})
