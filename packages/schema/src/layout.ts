import { Config, Context, Effect, Layer, Path } from "effect"

import { ProjectFolder } from "./project-folder.ts"

const SEGMENT = /^(?!\.\.?$)[^/\\\0]+$/

export const ALLOCATION_LEAF = /^[0-9a-f]{4}$/

export const inside = (path: Path.Path, root: string, ...segments: ReadonlyArray<string>) => {
  const escaping = segments.find((segment) => !SEGMENT.test(segment))

  if (escaping !== undefined)
    throw new Error(`${JSON.stringify(escaping)} is not one path segment, so it cannot name a folder under ${root}`)

  return path.join(root, ...segments)
}

export const UserUid = Context.Reference<number | undefined>("@vibest/schema/UserUid", {
  defaultValue: () => undefined,
})

export interface EmbeddedAssetPaths {
  readonly harnesses: string
  readonly skills: string
}

export const EmbeddedAssets = Context.Reference<(home: string) => EmbeddedAssetPaths | undefined>(
  "@vibest/schema/EmbeddedAssets",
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
    readonly upgradeLog: string
    readonly identity: string
    readonly worktrees: string
    readonly projects: string
    readonly config: string
    readonly plugins: string
    readonly mcpConfig: string
    readonly secrets: string
    readonly secretKey: string
    readonly irohKey: string
    readonly harnesses: string
    readonly cache: string
    readonly toolOutput: string
    readonly heap: string
    readonly scratchRoot: string
    readonly allocationWorktree: (repository: string, name: string) => string
    readonly project: (projectId: string) => string
    readonly artifacts: (projectId: string) => string
    readonly sessionFolder: (projectId: string, sessionId: string) => string
    readonly turnIndex: (projectId: string, sessionId: string) => string
    readonly codemodeFolder: (projectId: string, sessionId?: string) => string
    readonly scratchpadDir: (projectId: string) => string
  }
>()("@vibest/schema/Layout") {
  static readonly make = (home: string, scratchRoot?: string) =>
    Effect.gen(function* () {
      const path = yield* Path.Path
      const uid = yield* UserUid

      const tmp = yield* Config.String("TMPDIR").pipe(
        Config.withDefault("/tmp"),
        Effect.orElseSucceed(() => "/tmp"),
      )

      const resolvedScratch = scratchRoot ?? path.join(tmp, uid === undefined ? "vibest" : `vibest-${uid}`)
      const worktrees = path.join(home, "worktrees")
      const projects = path.join(home, ProjectFolder.projects)

      return Layout.of({
        home,
        database: path.join(home, "vibest.db"),
        socket: path.join(home, "vibest.sock"),
        serverInfo: path.join(home, "vibestd.json"),
        log: path.join(home, "vibestd.log"),
        upgradeLog: path.join(home, "upgrade.log"),
        identity: path.join(home, "identity.json"),
        worktrees,
        projects,
        config: path.join(home, "vibest.json"),
        plugins: path.join(home, "plugins"),
        mcpConfig: path.join(home, "mcp.json"),
        secrets: path.join(home, "secrets.enc"),
        secretKey: path.join(home, "secrets.key"),
        irohKey: path.join(home, "iroh.key"),
        harnesses: path.join(home, "harnesses"),
        cache: path.join(home, "cache"),
        toolOutput: path.join(home, "tool-output"),
        heap: path.join(home, "heap"),
        scratchRoot: resolvedScratch,
        allocationWorktree: (repository, name) => inside(path, worktrees, repository, name),
        project: (projectId) => inside(path, projects, projectId),
        artifacts: (projectId) => inside(path, projects, projectId, ProjectFolder.artifacts),
        sessionFolder: (projectId, sessionId) => inside(path, projects, projectId, ProjectFolder.sessions, sessionId),
        turnIndex: (projectId, sessionId) =>
          inside(path, projects, projectId, ProjectFolder.sessions, sessionId, "turns.index"),
        codemodeFolder: (projectId, sessionId) =>
          sessionId === undefined
            ? inside(path, projects, projectId, ProjectFolder.codemode)
            : inside(path, projects, projectId, ProjectFolder.sessions, sessionId, ProjectFolder.codemode),
        scratchpadDir: (projectId) => inside(path, resolvedScratch, projectId, "scratchpad"),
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

export const VibestCommand = Context.Reference<ReadonlyArray<string>>("@vibest/schema/VibestCommand", {
  defaultValue: () => ["vibest"],
})

export const shellQuote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)
