import os from "node:os"

import { Layout } from "@vibest/schema/layout"
import type { Project } from "@vibest/schema/project"
import { Effect, FileSystem, type Schema } from "effect"

import { InboxStore } from "../src/inbox/store.ts"
import { ProjectStore } from "../src/project/store.ts"
import { SessionStore } from "../src/session/store.ts"

export const projectOf = (directory: string) =>
  Effect.gen(function* () {
    const projectStore = yield* ProjectStore.Service
    const at = yield* projectStore.projectAt(directory)

    return at === undefined ? yield* projectStore.createProject(directory, []) : at.id
  })

export const tempDirectory = (prefix: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem

    return yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ directory: os.tmpdir(), prefix }))
  }).pipe(Effect.orDie)

export const withoutRuntimePlugins = {
  plugins: ["-vibest.runtime-herdr-core", "-vibest.runtime-herdr", "-vibest.runtime-rex"],
} as const

export const tempDaemonLayout = (config: Schema.JsonObject = {}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const layout = yield* Layout.make(yield* tempDirectory("vibest-home-"))
    yield* fs.writeFileString(layout.config, JSON.stringify({ ...config, ...withoutRuntimePlugins }), { flag: "wx" })

    return layout
  })

export const rootPending = (
  sessionStore: SessionStore.Interface,
  inboxStore: InboxStore.Interface,
  projectId: Project.Id,
) =>
  Effect.flatMap(sessionStore.lastOpenedRoot(projectId), (entry) =>
    entry === undefined ? Effect.succeed([]) : inboxStore.pendingInbox(entry.id),
  )
