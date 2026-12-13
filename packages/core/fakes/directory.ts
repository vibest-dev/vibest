import os from "node:os"

import { Project } from "@vibest/schema/project"
import { Effect, FileSystem } from "effect"

import { InboxStore } from "../src/inbox/store.ts"
import { ProjectStore } from "../src/project/store.ts"
import { SessionStore } from "../src/session/store.ts"

export const projectOf = (directory: string) =>
  Effect.gen(function* () {
    const projectStore = yield* ProjectStore.Service
    const at = yield* projectStore.projectAt(directory)

    return at === undefined ? yield* projectStore.createProject(directory, []) : Project.Id.make(at.id)
  })

export const tempDirectory = (prefix: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem

    return yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ directory: os.tmpdir(), prefix }))
  }).pipe(Effect.orDie)

export const rootPending = (
  sessionStore: SessionStore.Interface,
  inboxStore: InboxStore.Interface,
  projectId: string,
) =>
  Effect.flatMap(sessionStore.lastOpenedRoot(projectId), (entry) =>
    entry === undefined ? Effect.succeed([]) : inboxStore.pendingInbox(entry.id),
  )
