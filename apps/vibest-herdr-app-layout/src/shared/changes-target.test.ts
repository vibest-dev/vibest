import { activeProjectMember, projectGroups } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { emptyState } from "@vibest/state/watch-state"
import { placeIn } from "@vibest/state/worktrees"
import { describe, expect, it } from "vitest"

import { applyChangesSignal, type ChangesTarget, resolveChangesPlace } from "./changes-target.ts"

const LOCAL = "00000000-0000-4000-8000-000000000001"
const MINI = "00000000-0000-4000-8000-000000000002"

const makeState = (remoteStatus: "connected" | "unreachable" = "connected"): VibestState => ({
  ...emptyState(""),
  localEnvironmentId: LOCAL,
  environments: [
    {
      name: "Mini",
      environmentId: MINI,
      target: { type: "ssh" as const, destination: "mini" },
      status: remoteStatus,
      here: [{ runtime: "hc" as const, visible: true, as: "mini" }],
    },
  ],
  projects: [
    {
      environmentId: LOCAL,
      changedAt: 0,
      project: {
        projectId: "p-local",
        directory: "/local/vibest",
        archivedAt: null,
        repositories: [{ path: "/local/vibest", identity: "github.com/vibest-dev/vibest" }],
      },
    },
    {
      environmentId: MINI,
      changedAt: 0,
      project: {
        projectId: "p-remote",
        directory: "/remote/vibest",
        archivedAt: null,
        repositories: [{ path: "/remote/vibest", identity: "github.com/vibest-dev/vibest" }],
      },
    },
  ],
  sessions: [],
})

describe("changes target routing", () => {
  it("switches to a remote agent's checkout, keeps it across redraws, clears back to local on Show changes, and never falls back when offline", () => {
    const state = makeState("connected")
    const [group] = projectGroups(state)
    const localMember = group!.members.find((m) => m.environmentId === LOCAL)!
    const remoteMember = group!.members.find((m) => m.environmentId === MINI)!
    const localFallback = () => placeIn({ group: group!, top: null, member: localMember }, null, undefined)
    const requested = new Map<string, ChangesTarget>()

    expect(activeProjectMember(group, null)?.environmentId).toBe(LOCAL)
    expect(localMember.machine).toBeNull()
    expect(remoteMember.machine).toBe("mini")

    applyChangesSignal(requested, group!.key, {
      projectKey: group!.key,
      environmentId: remoteMember.environmentId,
      projectId: remoteMember.project.project.projectId,
      directory: "/remote/wt-1",
    })

    const remotePlace = resolveChangesPlace(state, group!, requested, localFallback)
    expect(remotePlace).not.toBeNull()
    expect(remotePlace?.on).toBe("mini")
    expect(remotePlace?.environmentId).toBe(MINI)
    expect(remotePlace?.wanted).toBe("/remote/wt-1")

    applyChangesSignal(requested, group!.key, null)
    const stillRemote = resolveChangesPlace(state, group!, requested, localFallback)
    expect(stillRemote).not.toBeNull()
    expect(stillRemote?.on).toBe("mini")
    expect(stillRemote?.wanted).toBe("/remote/wt-1")

    const offlineState = makeState("unreachable")
    const [offlineGroup] = projectGroups(offlineState)
    expect(resolveChangesPlace(offlineState, offlineGroup!, requested, localFallback)).toBeNull()

    applyChangesSignal(requested, group!.key, "clear")
    const backLocal = resolveChangesPlace(state, group!, requested, localFallback)
    expect(backLocal).not.toBeNull()
    expect(backLocal?.on).toBeNull()
    expect(backLocal?.environmentId).toBe(LOCAL)
    expect(backLocal?.wanted).toBe("/local/vibest")
  })
})
