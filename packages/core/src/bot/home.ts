import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Effect, FileSystem, Layer, Path } from "effect"

import { BOT_RUNTIME, isBot } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { ProjectStore } from "../project/store.ts"
import * as Reactor from "../reactor.ts"
import { SessionStore } from "../session/store.ts"
import { botText } from "./text.ts"

export * as BotHome from "./home.ts"

const SOUL = "soul.md"

const HEAD = /^---\n([\s\S]*?)\n---\n?/

export interface Soul {
  readonly name: string
  readonly program: string
  readonly model: string | null
  readonly character: string
}

export const soulOf = (folder: string, content: string): Soul => {
  const [head = "", lines = ""] = HEAD.exec(content) ?? []

  const field = (name: string) => new RegExp(`^${name}:[ \\t]*(\\S.*)$`, "m").exec(lines)?.[1]?.trim()

  return {
    name: field("name") ?? folder,
    program: field("program") ?? "claude",
    model: field("model") ?? null,
    character: content.slice(head.length).trim(),
  }
}

const readSoul = Effect.fn("BotHome.readSoul")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  return soulOf(path.basename(folder), yield* fs.readFileString(path.join(folder, SOUL)))
})

export const startOf = Effect.fn("BotHome.startOf")(function* (folder: string, id: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { name, model, character } = yield* readSoul(folder)
  const memoryDir = path.join(folder, "memory")
  yield* fs.makeDirectory(memoryDir, { recursive: true })

  return { projectDir: folder, memoryDir, model, systemPrompt: `${botText(name, id)}\n\n${character}` }
})

const findBots = Effect.gen(function* () {
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service

  const takeUp = Effect.fnUntraced(function* (agent: string) {
    const folder = layout.bot(agent)

    if (!(yield* fs.exists(path.join(folder, SOUL)))) return
    const { name, program, model } = yield* readSoul(folder)
    const root = yield* fs.realPath(folder)
    const known = yield* projectStore.projectAt(root)

    if (known !== undefined && known.archivedAt !== null) return
    const projectId = known?.id ?? (yield* projectStore.createProject(root, []))

    if ((yield* sessionStore.listSessions({ projectId, stopped: true })).some(isBot)) return
    const now = yield* Clock.currentTimeMillis

    yield* sessionStore.insertSession(
      {
        id: yield* sessionStore.newSessionId,
        agent,
        name,
        harnessId: program,
        provider: null,
        model,
        harnessSessionId: null,
        runtime: BOT_RUNTIME,
        terminal: null,
        status: "unknown",
        startedAt: null,
        exitedAt: null,
        executionState: "none",
        executionPromptedAt: 0,
        createdAt: now,
        lastActiveAt: now,
      },
      projectId,
      { cwd: root },
    )
  })

  const folders = yield* fs.readDirectory(layout.bots).pipe(Effect.orElseSucceed(() => []))

  yield* Effect.forEach(folders, (name) => takeUp(name).pipe(Reactor.logFailure(`take up the bot ${name}`)), {
    discard: true,
  })
})

export const node = LayerNode.make({
  name: "@vibest/BotHome",
  layer: Layer.effectDiscard(findBots),
  deps: [ProjectStore.node, SessionStore.node, PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path],
})
