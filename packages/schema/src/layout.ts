import { Config, Context, Effect, Layer, Path } from "effect"

import { ProjectFolder } from "./project-folder.ts"

export const UserUid = Context.Reference<number | undefined>("vibest/UserUid", {
  defaultValue: () => undefined,
})

export interface EmbeddedAssetPaths {
  readonly harnesses: string
  readonly skills: string
}

export const EmbeddedAssets = Context.Reference<(home: string) => EmbeddedAssetPaths | undefined>(
  "vibest/EmbeddedAssets",
  { defaultValue: () => () => undefined },
)

export class Layout extends Context.Service<
  Layout,
  {
    readonly home: string
    readonly database: string
    readonly socket: string
    readonly serverInfo: string
    readonly log: string
    readonly identity: string
    readonly worktrees: string
    readonly projects: string
    readonly config: string
    readonly plugins: string
    readonly mcpConfig: string
    readonly secrets: string
    readonly secretKey: string
    readonly harnesses: string
    readonly cache: string
    readonly toolOutput: string
    readonly heap: string
    readonly scratchRoot: string
    readonly allocationWorktree: (repository: string, name: string) => string
    readonly project: (projectId: string) => string
    readonly artifacts: (projectId: string) => string
    readonly sessionFolder: (projectId: string, sessionId: string) => string
    readonly scratchpadDir: (projectId: string) => string
  }
>()("vibest/Layout") {
  static readonly make = (home: string, scratchRoot?: string) =>
    Effect.gen(function* () {
      const path = yield* Path.Path
      const uid = yield* UserUid

      const tmp = yield* Config.String("TMPDIR").pipe(
        Config.withDefault("/tmp"),
        Effect.orElseSucceed(() => "/tmp"),
      )

      const resolvedScratch = scratchRoot ?? path.join(tmp, uid === undefined ? "vibest" : `vibest-${uid}`)

      return Layout.of({
        home,
        database: path.join(home, "vibest.db"),
        socket: path.join(home, "vibest.sock"),
        serverInfo: path.join(home, "vibestd.json"),
        log: path.join(home, "vibestd.log"),
        identity: path.join(home, "identity.json"),
        worktrees: path.join(home, "worktrees"),
        projects: path.join(home, ProjectFolder.projects),
        config: path.join(home, "vibest.json"),
        plugins: path.join(home, "plugins"),
        mcpConfig: path.join(home, "mcp.json"),
        secrets: path.join(home, "secrets.enc"),
        secretKey: path.join(home, "secrets.key"),
        harnesses: path.join(home, "harnesses"),
        cache: path.join(home, "cache"),
        toolOutput: path.join(home, "tool-output"),
        heap: path.join(home, "heap"),
        scratchRoot: resolvedScratch,
        allocationWorktree: (repository, name) => path.join(home, "worktrees", repository, name),
        project: (projectId) => path.join(home, ProjectFolder.projects, projectId),
        artifacts: (projectId) => path.join(home, ProjectFolder.projects, projectId, ProjectFolder.artifacts),
        sessionFolder: (projectId, sessionId) =>
          path.join(home, ProjectFolder.projects, projectId, ProjectFolder.sessions, sessionId),
        scratchpadDir: (projectId) => path.join(resolvedScratch, projectId, "scratchpad"),
      })
    })

  static readonly layer = Layer.effect(
    Layout,
    Effect.gen(function* () {
      const path = yield* Path.Path

      const home = yield* Config.String("VIBEST_HOME").pipe(
        Config.orElse(() => Config.String("HOME").pipe(Config.map((h) => path.join(h, ".vibest")))),
      )

      return yield* Layout.make(home)
    }),
  )
}

export const VibestCommand = Context.Reference<ReadonlyArray<string>>("vibest/VibestCommand", {
  defaultValue: () => ["vibest"],
})

export const shellQuote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)
