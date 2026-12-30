import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { VibestAutomation } from "@vibest/app-api/api"
import { useApp, useLive } from "@vibest/app-api/context"
import { useAutomations, useDisconnected, useGroups, usePause } from "@vibest/app-api/project-data"
import { automationsKey } from "@vibest/app-api/queries"
import { projectFinder } from "@vibest/state/attention"
import {
  ago,
  automationActions,
  automationNow,
  automationSections,
  creatorOf,
  fenced,
  hasFailed,
  type HubAutomation,
  matchSession,
  nextRun,
  outputOf,
  recipientOf,
  resolveSession,
  runCounts,
  STATUS_TEXT,
  targetText,
  triggerLabel,
  triggerWithZone,
} from "@vibest/state/automations"
import { confirmTitle } from "@vibest/state/confirm-text"
import { fullName, type ProjectGroup } from "@vibest/state/project-groups"
import type { VibestSession } from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"
import { useState } from "react"
import { Alert, StyleSheet, View } from "react-native"

import { Markdown } from "../chat/markdown.tsx"
import { useDemoExit } from "../demo-mark.tsx"
import { useEndedSessions } from "../ended.ts"
import { HeaderActions } from "../header-actions"
import { ICONS } from "../icon.tsx"
import { useRowLink } from "../list-place.ts"
import { ProjectMark, StatusPill } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { useNow } from "../now.ts"
import { useRefresh } from "../refresh.ts"
import { agentHref, automationHref } from "../routes.ts"
import { space, type ToneName, useTheme } from "../theme.ts"
import { Button, EmptyState, ListRow, MARK_ROW_INSET, Screen, Section, StaleBanner, Title, Txt } from "../ui.tsx"

const FEW = 3

const SENDS_TO = "Sends to "

const toneOf = (automation: HubAutomation, now: number): ToneName => {
  if (hasFailed(automation, now)) return "error"

  return automation.status === "active" ? "working" : "idle"
}

function AutomationRow({ item, group, now }: { item: HubAutomation; group: ProjectGroup | null; now: number }) {
  const link = useRowLink(automationHref(item.environmentId, item.automationId))
  const away = useDisconnected(item.environmentId)
  const project = group === null ? "" : fullName(group)

  return (
    <ListRow
      {...link}
      chevron
      label={item.name}
      leading={<ProjectMark name={group?.label ?? ""} />}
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
      <HeaderActions demo={useDemoExit()} />
      <StaleBanner />
      {automations.length === 0 ? (
        <Nothing icon={ICONS.automation} loading={loading} missing={missing || unknown} what="Automations">
          <EmptyState
            icon={ICONS.automation}
            text="Scheduled and event automations show up here."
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
                group={projectOf(item)}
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

function Actions({
  item,
  away,
  now,
  openTarget,
  targetArchived,
}: {
  item: VibestAutomation
  away: boolean
  now: number
  openTarget: VibestSession | null
  targetArchived: boolean
}) {
  const { api, notify } = useApp()
  const router = useRouter()
  const queryClient = useQueryClient()
  const pause = usePause()
  const { automationId, environmentId } = item
  const buttons = automationActions(item, now, targetArchived)
  const active = buttons.pause
  const canToggle = !away && (buttons.pause || buttons.resume)
  const canRun = !away && buttons.runNow
  const canRemove = !away && buttons.remove

  const run = useMutation({
    mutationFn: () => api.runAutomation({ automationId, environmentId }),
    onSuccess: () => {
      notify.done("Automation started")
      void queryClient.invalidateQueries({ queryKey: automationsKey(environmentId) })
    },
    onError: (error) => notify.failed("Couldn't run the automation", error),
  })

  const remove = useMutation({
    mutationFn: () => api.removeAutomation({ automationId, environmentId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: automationsKey(environmentId) })
      router.back()
    },
    onError: (error) => notify.failed("Couldn't remove the automation", error),
  })

  const askRemove = () =>
    Alert.alert(confirmTitle("Remove", item.name), "It leaves the list and cannot be restored.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => remove.mutate() },
    ])

  if (!canToggle && !canRun && openTarget === null && !canRemove) return null

  return (
    <View style={styles.actionsWrap}>
      {canToggle || canRun ? (
        <View style={styles.actions}>
          {canToggle ? (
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
          ) : null}
          {canRun ? (
            <View style={styles.action}>
              <Button busy={run.isPending} icon={ICONS.play} onPress={() => run.mutate()} testID="run-now">
                Run now
              </Button>
            </View>
          ) : null}
        </View>
      ) : null}
      {openTarget === null ? null : (
        <Button
          icon={ICONS.chats}
          kind="secondary"
          onPress={() =>
            router.push(
              agentHref(openTarget.session.environmentId, openTarget.session.projectId, openTarget.session.sessionId),
            )
          }
          testID="open-session"
        >
          Open session
        </Button>
      )}
      {canRemove ? (
        <Button busy={remove.isPending} kind="secondary" onPress={askRemove} testID="remove-automation">
          Remove
        </Button>
      ) : null}
    </View>
  )
}

export function AutomationDetail({ automationId, environmentId }: { automationId: string; environmentId: string }) {
  const theme = useTheme()
  const state = useLive((each) => each)
  const { loading, missing, automations } = useAutomations()
  const groups = useGroups()
  const away = useDisconnected(environmentId)
  const refresh = useRefresh("automations")
  const now = useNow()
  const item = automations.find((a) => a.automationId === automationId && a.environmentId === environmentId)

  const group = item === undefined ? null : projectFinder(groups)(item)

  const creatorRef =
    item !== undefined && item.actor.type === "session"
      ? { environmentId: item.environmentId, sessionId: item.actor.sessionId }
      : null

  const recipientRef = item === undefined ? null : recipientOf(item)
  const liveSessions = state.sessions.map(({ session }) => session)
  const liveCreator = creatorRef === null ? null : matchSession(liveSessions, creatorRef)
  const liveRecipient = recipientRef === null ? null : matchSession(liveSessions, recipientRef)

  const needsEnded =
    item !== undefined &&
    group !== null &&
    ((liveCreator !== null && liveCreator.kind === "none") || (liveRecipient !== null && liveRecipient.kind === "none"))

  const ended = useEndedSessions(needsEnded ? [environmentId] : [], state)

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

  const allSessions = needsEnded ? [...liveSessions, ...ended.sessions] : liveSessions
  const complete = needsEnded && !away && !ended.missing
  const creatorResolved = creatorRef === null ? null : resolveSession(allSessions, creatorRef, complete)

  const recipientResolved =
    recipientRef === null
      ? null
      : creatorRef !== null && recipientRef.sessionId === creatorRef.sessionId
        ? creatorResolved
        : resolveSession(allSessions, recipientRef, complete)

  const creator = creatorOf(item, group, creatorResolved)
  const target = targetText(item, recipientResolved, creator)
  const receiver = target?.startsWith(SENDS_TO) ? target.slice(SENDS_TO.length) : null
  const output = outputOf(item)
  const failed = !away && hasFailed(item, now)

  const nextLine =
    !away && item.status === "active"
      ? item.trigger.type === "event"
        ? "Waiting for the event"
        : `${item.retryAt === undefined ? "Next run" : "Next retry"} ${nextRun(item, now)}`
      : null

  const counts = item.runCount > 0 || item.failures > 0 ? runCounts(item) : null
  const targetResolved = recipientResolved ?? creatorResolved
  const targetArchived = targetResolved?.archived ?? false

  const openTarget =
    targetResolved?.id == null
      ? null
      : (group?.sessions.find(
          ({ session }) => session.environmentId === item.environmentId && session.sessionId === targetResolved.id,
        ) ?? null)

  return (
    <Screen onRefresh={refresh} reading>
      <StaleBanner environmentId={environmentId} />
      <Title>{item.name}</Title>
      <Actions away={away} item={item} now={now} openTarget={openTarget} targetArchived={targetArchived} />
      <Section>
        <ListRow
          title="Status"
          trailing={<StatusPill tone={toneOf(item, now)}>{STATUS_TEXT.get(item.status) ?? item.status}</StatusPill>}
        />
        <ListRow subtitle={triggerWithZone(item)} title="Runs">
          {nextLine === null ? null : <Txt kind="small">{nextLine}</Txt>}
          {failed && item.lastRunAt === undefined ? (
            <Txt color={theme.tones.error.text} kind="small">
              Last run failed
            </Txt>
          ) : null}
        </ListRow>
        {item.lastRunAt === undefined ? null : (
          <ListRow
            subtitle={counts === null ? ago(item.lastRunAt, now) : `${ago(item.lastRunAt, now)} · ${counts}`}
            title="Last run"
          >
            {failed ? (
              <Txt color={theme.tones.error.text} kind="small">
                Last run failed
              </Txt>
            ) : null}
          </ListRow>
        )}
        {target === null ? null : (
          <ListRow subtitle={receiver ?? target} title={receiver === null ? "Sends" : SENDS_TO.trim()} />
        )}
        {group === null ? null : <ListRow subtitle={fullName(group)} title="Project" />}
      </Section>
      <Section title={item.action.type === "prompt" ? "Prompt" : "Code"}>
        <View style={styles.block}>
          <Markdown text={item.action.type === "prompt" ? item.action.prompt : fenced(item.action.code, "js")} />
        </View>
      </Section>
      {output === null ? null : (
        <Section title="Last output">
          <View style={styles.block}>
            <Txt>{output}</Txt>
          </View>
        </Section>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: space.lg, paddingVertical: space.md },
  actionsWrap: { gap: space.sm },
  actions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1 },
})
