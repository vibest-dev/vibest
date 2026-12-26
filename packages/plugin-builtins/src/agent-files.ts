import { Plugin } from "@vibest/plugin/builtin"
import { Effect, FileSystem, Path } from "effect"
import { Digest } from "effect/crypto"

import type { AgentFile, agentsFrom } from "./agent-file.ts"

type LoadedAgents = ReturnType<typeof agentsFrom>

const EMPTY_AGENTS: LoadedAgents = { definitions: [], invalid: [] }

interface Snapshot {
  readonly files: ReadonlyArray<AgentFile>
  readonly unreadable?: string
}

export const agentFilesPlugin = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const digest = yield* Digest.Digest
    const folder = path.join(home, "agents")
    let lastRead: ReadonlyArray<AgentFile> = []

    const readFiles = (names: ReadonlyArray<string>) =>
      Effect.forEach(names.filter((name) => name.endsWith(".md")).toSorted(), (name): Effect.Effect<AgentFile> => {
        const file = path.join(folder, name)

        return fs.readFileString(file).pipe(
          Effect.map((text) => ({ name, path: file, text })),
          Effect.orElseSucceed(() => ({ name, path: file, text: undefined })),
        )
      })

    const read: Effect.Effect<Snapshot> = fs.readDirectory(folder).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
      Effect.flatMap(readFiles),
      Effect.map((files): Snapshot => {
        lastRead = files

        return { files }
      }),
      Effect.catch((error) => Effect.succeed({ files: lastRead, unreadable: error.message })),
    )

    const pluginFor = (loaded: LoadedAgents, unreadable?: string) =>
      Plugin.define({
        id: "vibest.agent-files",
        effect: (ctx) =>
          ctx.agent.transform((editor) => {
            if (unreadable !== undefined)
              editor.invalid({ source: folder, error: `the folder cannot be read: ${unreadable}` })

            for (const definition of loaded.definitions) editor.add(definition)

            for (const agent of loaded.invalid) editor.invalid(agent)
          }),
      })

    const parseAgents = (files: ReadonlyArray<AgentFile>): Effect.Effect<LoadedAgents> =>
      files.length === 0
        ? Effect.succeed(EMPTY_AGENTS)
        : Effect.promise(() => import("./agent-file.ts")).pipe(Effect.map((mod) => mod.agentsFrom(files)))

    const revise = Effect.gen(function* () {
      const snapshot = yield* read
      const hex = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(JSON.stringify(snapshot)))
      const loaded = yield* parseAgents(snapshot.files)

      return { revision: hex.slice(0, 12), plugin: pluginFor(loaded, snapshot.unreadable) }
    }).pipe(
      Effect.catch(() =>
        Effect.map(parseAgents(lastRead), (loaded) => ({ revision: "unhashed", plugin: pluginFor(loaded) })),
      ),
    )

    return { plugin: pluginFor(EMPTY_AGENTS), revise }
  })
