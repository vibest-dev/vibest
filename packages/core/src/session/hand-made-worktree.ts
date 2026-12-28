import { Effect, FileSystem } from "effect"

import type { WorktreeLocation } from "../worktree/location.ts"
import type { SessionStore } from "./store.ts"

export const handMadeWorktree = (sessionStore: SessionStore.Interface, location: WorktreeLocation.Interface) =>
  Effect.fn("Session.handMadeWorktree")(function* (sessionId: string, projectDirectory: string) {
    if (!(yield* sessionStore.isRoot(sessionId))) return undefined
    const directory = yield* sessionStore.sessionDirectory(sessionId)

    if (!directory || directory === projectDirectory || (yield* location.managed(directory, projectDirectory)))
      return undefined
    const fs = yield* FileSystem.FileSystem

    return (yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => false))) ? directory : undefined
  })
