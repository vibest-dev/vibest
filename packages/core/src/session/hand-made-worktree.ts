import { Effect, FileSystem } from "effect"

import type { WorktreeLocation } from "../worktree/location.ts"
import type { SessionStore } from "./store.ts"

export const handMadeWorktree = (sessionStore: SessionStore.Interface, location: WorktreeLocation.Interface) =>
  Effect.fn("Session.handMadeWorktree")(function* (sessionId: string, projectDirectory: string) {
    const firstThere = (yield* sessionStore.earlierInDirectory(sessionId)) ?? sessionId

    if (!(yield* sessionStore.isRoot(firstThere))) return undefined
    const directory = yield* sessionStore.sessionDirectory(sessionId)

    if (!directory || directory === projectDirectory || (yield* location.managed(directory, projectDirectory)))
      return undefined
    const fs = yield* FileSystem.FileSystem

    return (yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => false))) ? directory : undefined
  })

export const worktreeItsAgentsStartFrom = (
  sessionStore: SessionStore.Interface,
  location: WorktreeLocation.Interface,
) =>
  Effect.fn("Session.worktreeItsAgentsStartFrom")(function* (sessionId: string, projectDirectory: string) {
    return (yield* sessionStore.isRoot(sessionId))
      ? yield* handMadeWorktree(sessionStore, location)(sessionId, projectDirectory)
      : undefined
  })
