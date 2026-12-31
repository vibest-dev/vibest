import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query"
import type { VibestAutomation } from "@vibest/app-api/api"
import { useApp, useLive } from "@vibest/app-api/context"
import { useAutomations, useDisconnected, useGroups, usePause } from "@vibest/app-api/project-data"
import { automationsKey, sessionKey as sessionQueryKey } from "@vibest/app-api/queries"
import { projectFinder } from "@vibest/state/attention"
import {
  ago,
  automationActions,
  automationNow,
  automationSections,
  automationSessionRefs,
  automationStatusText,
  creatorOf,
  fenced,
  hasFailed,
  type HubAutomation,
  matchSession,
  nextRun,
  outputOf,
  resolveAutomationSessions,
  type ResolvedSession,
  runCounts,
  targetText,
  titleOf,
  triggerLabel,
  triggerWithZone,
  UNKNOWN_SESSION,
} from "@vibest/state/automations"
import { confirmTitle } from "@vibest/state/confirm-text"
import { fullName, type ProjectGroup } from "@vibest/state/project-groups"
import {
  isDisconnected,
  sessionKey,
  type SessionRef,
  type VibestSession,
  type WatchedState,
} from "@vibest/state/vibest-model"
import { useRouter } from "expo-router"
import { useState } from "react"
import { Alert, StyleSheet, View } from "react-native"

import { Markdown } from "../chat/markdown.tsx"
import { useDemoExit } from "../demo-mark.tsx"
import { HeaderActions } from "../header-actions"
import { useRowLink } from "../list-place.ts"
import { ProjectMark, StatusPill, TILE_SM } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { useNow } from "../now.ts"
import { useRefresh } from "../refresh.ts"
import { agentHref, automationHref } from "../routes.ts"
import { space, type ToneName, useTheme } from "../theme.ts"
import { Button, EmptyState, ListRow, MARK_ROW_INSET, Screen, Section, StaleBanner, Title, Txt } from "../ui.tsx"

const FEW = 3

const SENDS_TO = "Sends to "

const toneOf = (automation: HubAutomation, now: number, targetArchived = false): ToneName => {
  if (hasFailed(automation, now)) return "error"

  return automation.status === "active" && !targetArchived ? "working" : "idle"
}

const activeTargetOf = (item: HubAutomation): SessionRef | null => {
  if (item.status !== "active") return null

  const refs = automationSessionRefs(item)

  return refs.recipient ?? refs.creator
}

const useSessionLookups = (refs: readonly SessionRef[], state: WatchedState) => {
  const { api } = useApp()
  const live = state.sessions.map(({ session }) => session)
  const missing = new Map<string, SessionRef>()

  for (const ref of refs) {
    if (matchSession(live, ref).kind === "none" && !isDisconnected(state, ref.environmentId))
      missing.set(sessionKey(ref), ref)
  }

  const asked = [...missing.values()]

  const found = useQueries({
    queries: asked.map((ref) => ({
      queryKey: sessionQueryKey(ref.environmentId, ref.sessionId),
      queryFn: () => api.session(ref.sessionId, ref.environmentId),
      staleTime: 0,
      refetchOnMount: "always" as const,
      retry: false,
    })),
    combine: (results) => new Map(asked.map((ref, i) => [sessionKey(ref), results[i]?.data?.session])),
  })

  return (ref: SessionRef): ResolvedSession => {
    const matched = matchSession(live, ref)

    if (matched.kind === "one") return { id: matched.value.sessionId, name: titleOf(matched.value), archived: false }

    if (matched.kind === "ambiguous") return UNKNOWN_SESSION

    const session = found.get(sessionKey(ref))

    if (session) return { id: session.sessionId, name: titleOf(session), archived: session.state === "archived" }

    return UNKNOWN_SESSION
  }
}

function AutomationRow({
  item,
  group,
  now,
  targetArchived,
}: {
  item: HubAutomation
  group: ProjectGroup | null
  now: number
  targetArchived: boolean
}) {
  const link = useRowLink(automationHref(item.environmentId, item.automationId))
  const away = useDisconnected(item.environmentId)
  const project = group === null ? "" : fullName(group)

  return (
    <ListRow
      {...link}
      chevron
      label={item.name}
      leading={
        <View style={styles.markSlot}>
          <ProjectMark name={group?.label ?? ""} size={TILE_SM} />
        </View>
      }
      subtitle={`${triggerLabel(item.trigger)}\n${away ? project : `${automationNow(item, now, targetArchived)} · ${project}`}`}
      testID={`automation-${item.name}`}
      title={item.name}
      trailing={!away && hasFailed(item, now) ? <StatusPill tone="error">Failed</StatusPill> : null}
    />
  )
}

export function AutomationList() {
  const state = useLive((each) => each)
  const { loading, missing, automations } = useAutomations()
  const unknown = state.note !== "" && state.projects.length === 0
  const projectOf = projectFinder(useGroups())
  const refresh = useRefresh("automations")
  const now = useNow()
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  const resolve = useSessionLookups(
    automations.flatMap((item) => {
      const target = activeTargetOf(item)

      return target === null ? [] : [target]
    }),
    state,
  )

  const targetArchivedOf = (item: HubAutomation): boolean => {
    const target = activeTargetOf(item)

    return target !== null && resolve(target).archived
  }

  return (
    <Screen onRefresh={refresh}>
      <HeaderActions demo={useDemoExit()} />
      <StaleBanner />
      {automations.length === 0 ? (
        <Nothing icon="automation" loading={loading} missing={missing || unknown} what="Automations">
          <EmptyState
            icon="automation"
            text="Scheduled and event automations show up here."
            title="No automations yet"
          />
        </Nothing>
      ) : null}
      {automationSections(automations, now, targetArchivedOf).map(({ title, shown, items }) => {
        const some = open.has(title) ? items : items.slice(0, Math.max(shown, FEW))

        return (
          <Section inset={MARK_ROW_INSET} key={title} title={title}>
            {some.map((item) => (
              <AutomationRow
                item={item}
                key={`${item.environmentId}:${item.automationId}`}
                now={now}
                group={projectOf(item)}
                targetArchived={targetArchivedOf(item)}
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
                icon={active ? "pause" : "play"}
                kind="secondary"
                onPress={() => pause.mutate({ automationId, environmentId, paused: active })}
              >
                {active ? "Pause" : "Resume"}
              </Button>
            </View>
          ) : null}
          {canRun ? (
            <View style={styles.action}>
              <Button busy={run.isPending} icon="play" onPress={() => run.mutate()} testID="run-now">
                Run now
              </Button>
            </View>
          ) : null}
        </View>
      ) : null}
      {openTarget === null ? null : (
        <Button
          icon="message-square"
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
  const refs = item === undefined ? null : automationSessionRefs(item)

  const detailRefs =
    refs === null ? [] : [refs.creator, refs.recipient].filter((ref): ref is SessionRef => ref !== null)

  const resolve = useSessionLookups(detailRefs, state)

  if (item === undefined) {
    return (
      <Screen>
        <StaleBanner environmentId={environmentId} />
        <Nothing
          computers={[environmentId]}
          icon="automation"
          loading={loading}
          missing={missing && away}
          what="This automation"
        >
          <EmptyState icon="automation" text="It does not exist, or it was removed." title="No automation here" />
        </Nothing>
      </Screen>
    )
  }

  const sessions = resolveAutomationSessions(item, resolve)
  const creator = creatorOf(item, group, sessions.creator)
  const target = targetText(item, sessions.recipient, creator)
  const receiver = target?.startsWith(SENDS_TO) ? target.slice(SENDS_TO.length) : null
  const output = outputOf(item)
  const failed = !away && hasFailed(item, now)
  const targetArchived = sessions.target?.archived ?? false

  const nextLine =
    !away && item.status === "active" && !targetArchived
      ? item.trigger.type === "event"
        ? "Waiting for the event"
        : `${item.retryAt === undefined ? "Next run" : "Next retry"} ${nextRun(item, now)}`
      : null

  const counts = item.runCount > 0 || item.failures > 0 ? runCounts(item) : null

  const openTarget =
    sessions.target?.id == null
      ? null
      : (group?.sessions.find(
          ({ session }) => session.environmentId === item.environmentId && session.sessionId === sessions.target!.id,
        ) ?? null)

  return (
    <Screen onRefresh={refresh} reading>
      <StaleBanner environmentId={environmentId} />
      <Title>{item.name}</Title>
      <Actions away={away} item={item} now={now} openTarget={openTarget} targetArchived={targetArchived} />
      <Section>
        <ListRow
          title="Status"
          trailing={
            <StatusPill tone={toneOf(item, now, targetArchived)}>
              {automationStatusText(item, now, targetArchived)}
            </StatusPill>
          }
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
  markSlot: { width: 36, alignItems: "center", justifyContent: "center" },
  block: { paddingHorizontal: space.lg, paddingVertical: space.md },
  actionsWrap: { gap: space.sm },
  actions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1 },
})
