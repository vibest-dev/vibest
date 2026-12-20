import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { VibestAutomation } from "@vibest/app-api/api"
import { useApp } from "@vibest/app-api/context"
import { useAutomations, useGroups, usePause } from "@vibest/app-api/project-data"
import { automationsKey } from "@vibest/app-api/queries"
import type { Automation } from "@vibest/schema/automation"
import { relativeTime } from "@vibest/state/vibest-model"
import { useNavigation, useRouter } from "expo-router"
import { useEffect } from "react"

import { automationHref } from "../routes.ts"
import { Body, Button, Card, Ghost, Muted, Row, Screen, StaleBanner, Status, Title } from "../ui.tsx"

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
    <Card label={item.name} onPress={onOpen}>
      <Row>
        <Body>{item.name}</Body>
        <Status tone={AUTOMATION_TONE[item.status]}>{item.status}</Status>
      </Row>
      {project === null ? null : <Muted>{project}</Muted>}
      <Muted>{facts.join(" · ")}</Muted>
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
    </Card>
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
      {loading ? <Muted>Loading…</Muted> : null}
      {!loading && automations.length === 0 ? (
        <Muted>Scheduled and event automations agents create show up here.</Muted>
      ) : null}
      {automations.map((item) => (
        <AutomationCard
          item={item}
          key={`${item.environmentId}:${item.automationId}`}
          now={now}
          onOpen={() => router.push(automationHref(item.environmentId, item.automationId))}
          project={projectOf(item)}
        />
      ))}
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
      void queryClient.invalidateQueries({ queryKey: automationsKey(environmentId) })
    },
  })

  if (loading) {
    return (
      <Screen>
        <Muted>Loading…</Muted>
      </Screen>
    )
  }

  if (!item) {
    return (
      <Screen>
        <Title>Not found</Title>
        <Muted>This automation does not exist, or it was removed.</Muted>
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
      <Status tone={AUTOMATION_TONE[item.status]}>{item.status}</Status>
      {project === undefined ? null : <Muted>{project}</Muted>}
      <Row>
        {item.status === "done" ? null : (
          <Ghost
            disabled={pause.isPending}
            onPress={() => pause.mutate({ automationId, environmentId, paused: item.status === "active" })}
          >
            {item.status === "active" ? "Pause" : "Resume"}
          </Ghost>
        )}
        {item.status === "done" ? null : (
          <Button disabled={runNow.isPending} onPress={() => runNow.mutate()}>
            Run now
          </Button>
        )}
      </Row>
      <Card>
        <Muted>Trigger</Muted>
        <Body>{triggerText(item.trigger)}</Body>
        <Muted>Target</Muted>
        <Body>{target}</Body>
        <Muted>Runs</Muted>
        <Body>
          {item.runCount}
          {item.failures > 0 ? `, ${item.failures} failed` : ""}
        </Body>
        {item.lastRunAt === undefined ? null : (
          <>
            <Muted>Last run</Muted>
            <Body>
              {since(relativeTime(item.lastRunAt, now))}
              {item.lastOutcome === undefined ? "" : `, ${item.lastOutcome}`}
            </Body>
          </>
        )}
        {item.nextDueAt === undefined || item.status !== "active" ? null : (
          <>
            <Muted>Next run</Muted>
            <Body>{until(relativeTime(now, item.nextDueAt))}</Body>
          </>
        )}
      </Card>
      <Card>
        <Muted>{item.action.type === "prompt" ? "Prompt" : "Code"}</Muted>
        <Body>{item.action.type === "prompt" ? item.action.prompt : item.action.code}</Body>
      </Card>
      {item.lastOutput === undefined ? null : (
        <Card>
          <Muted>Last output</Muted>
          <Body>{item.lastOutput}</Body>
        </Card>
      )}
    </Screen>
  )
}
