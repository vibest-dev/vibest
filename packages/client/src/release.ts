import { messageOf } from "@vibest/schema/error"
import { compareVersions } from "@vibest/schema/semver"
import { Config, Effect, FileSystem, Option, Predicate, Schema, Stream } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export class UpdateError extends Schema.TaggedError<UpdateError>()("UpdateError", { message: Schema.String }) {}

export const isSemver = (v: string) =>
  /^\d+\.\d+\.\d+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/.test(v)

export type Channel = "stable" | "beta"

export const channelOf = (version: string): Channel => (version.includes("-") ? "beta" : "stable")

const isStable = (v: string) => isSemver(v) && !v.includes("-")

export const newestIn = (channel: Channel, versions: ReadonlyArray<string>) =>
  versions
    .filter(channel === "stable" ? isStable : isSemver)
    .reduce<string | undefined>((a, v) => (a === undefined || compareVersions(v, a) > 0 ? v : a), undefined)

const GITHUB_RELEASES = "https://github.com/vibest-dev/vibest/releases"

export const installMethod = (self: ReadonlyArray<string>, real?: string) => {
  if (self.length !== 1) return undefined
  const candidate = real ?? self[0]!

  if (/\/node_modules\/@vibest\/cli(?:-|$|\/)/.test(candidate) || /\/\.pnpm\/@vibest\+cli/.test(candidate))
    return { kind: "npm", path: candidate } as const

  const m =
    /^(.+)\/versions\/[^/]+\/bin\/vibest$/.exec(self[0]!) ?? /^(.+)\/versions\/[^/]+\/bin\/vibest$/.exec(candidate)

  return m ? ({ kind: "curl", share: m[1]! } as const) : undefined
}

export type InstallMethod = NonNullable<ReturnType<typeof installMethod>>

const read = <A>(url: string, body: (r: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, unknown>) =>
  HttpClient.get(url).pipe(
    Effect.filterOrFail(
      (r) => r.status !== 404,
      () => new Error(`no vibest release is published there yet`),
    ),
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(body),
    Effect.timeoutOrElse({ duration: "15 seconds", orElse: () => Effect.fail(new Error("no answer")) }),
    Effect.mapError((e) => new UpdateError({ message: `could not read ${url}: ${messageOf(e)}` })),
  )

const text = (r: HttpClientResponse.HttpClientResponse) => r.text

const newestOrFail = (channel: Channel, url: string, versions: ReadonlyArray<string>) => {
  const version = newestIn(channel, versions)

  if (version !== undefined) return Effect.succeed(version)
  const found = versions.length ? `it names ${versions.join(", ")}` : "it names none"

  return Effect.fail(
    new UpdateError({
      message:
        channel === "stable"
          ? `no stable vibest release yet (${url}: ${found}); the newest beta: vibest upgrade --beta`
          : `no vibest release at ${url} (${found})`,
    }),
  )
}

const viewArgs = (tag: string) => ["view", `@vibest/cli@${tag}`, "version", "--json"]

export const askedTags = (channel: Channel) =>
  channel === "beta" ? (["latest", "beta"] as const) : (["latest"] as const)

const decodeString = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String))

const decodeVersionField = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ version: Schema.String })))

export const versionFromView = (stdout: string) => {
  const trimmed = stdout.trim()

  if (trimmed === "") return undefined
  const direct = Option.getOrUndefined(decodeString(trimmed))

  if (direct !== undefined && isSemver(direct)) return direct
  const field = Option.getOrUndefined(decodeVersionField(trimmed))?.version

  if (field !== undefined && isSemver(field)) return field
  const last = trimmed.split(/\s+/).at(-1)?.replace(/^v/, "")

  return last !== undefined && isSemver(last) ? last : undefined
}

const missingTagText = ["no match found for version", "no matching version", "dist-tag not found"]

export const tagIsMissing = (code: number, stdout: string, stderr: string) => {
  if (code === 0) return versionFromView(stdout) === undefined
  const text = `${stdout}\n${stderr}`.toLowerCase()

  return missingTagText.some((answer) => text.includes(answer))
}

export const viewCommand = (realPath: string, pathEnv: string, tag: string) => {
  const args = viewArgs(tag)
  const bun = /^(.*)\/install\/global\/node_modules\//.exec(realPath)

  if (bun?.[1])
    return {
      preferred: `${bun[1]}/bin/bun`,
      program: "bun",
      args: ["pm", ...args],
      env: { BUN_INSTALL: bun[1] },
    }

  if (realPath.includes("/.pnpm/") || realPath.includes("/pnpm/global/") || realPath.includes("/links/@vibest/cli")) {
    const cut = realPath.indexOf("/global/")

    if (cut > 0) {
      const home = realPath.slice(0, cut)

      return {
        preferred: `${home}/pnpm`,
        program: "pnpm",
        args: [...args],
        env: { PNPM_HOME: home, PATH: `${home}/bin:${home}:${pathEnv}` },
      }
    }

    return { preferred: undefined, program: "pnpm", args: [...args], env: {} }
  }

  const marker = "/lib/node_modules/@vibest/"
  const index = realPath.indexOf(marker)

  if (index > 0) {
    const prefix = realPath.slice(0, index)

    return {
      preferred: `${prefix}/bin/npm`,
      program: "npm",
      args: [...args, "--prefix", prefix],
      env: {},
    }
  }

  return { preferred: undefined, program: "npm", args: [...args], env: {} }
}

const programOnDisk = (preferred: string | undefined, name: string) =>
  Effect.gen(function* () {
    if (preferred === undefined) return name
    const fs = yield* FileSystem.FileSystem
    const info = yield* fs.stat(preferred).pipe(Effect.orElseSucceed(() => undefined))

    return info?.type === "File" ? preferred : name
  })

const runView = (program: string, args: ReadonlyArray<string>, env: Record<string, string>, shown: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
        ChildProcess.make(program, args, { env, extendEnv: true, stdout: "pipe", stderr: "pipe" }),
      )

      const [stdout, stderr, code] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitCode,
        ],
        { concurrency: "unbounded" },
      )

      return { stdout, stderr, code }
    }),
  ).pipe(
    Effect.timeoutOrElse({
      duration: "15 seconds",
      orElse: () => Effect.fail(new UpdateError({ message: `could not read ${shown}: no answer` })),
    }),
    Effect.mapError((e) =>
      Predicate.isTagged(e, "UpdateError")
        ? e
        : new UpdateError({ message: `could not read ${shown}: ${messageOf(e)}` }),
    ),
  )

const npmLatest = Effect.fn("Release.npmLatest")(function* (channel: Channel, realPath: string) {
  const pathEnv = yield* Config.String("PATH").pipe(Config.withDefault(""))
  const named: Array<string> = []
  let shown = ""

  for (const tag of askedTags(channel)) {
    const command = viewCommand(realPath, pathEnv, tag)
    const program = yield* programOnDisk(command.preferred, command.program)

    shown = [program, ...command.args].join(" ")
    const ran = yield* runView(program, command.args, command.env, shown)

    if (tagIsMissing(ran.code, ran.stdout, ran.stderr)) continue

    if (ran.code !== 0) {
      const detail = ran.stderr.trim() || ran.stdout.trim() || `exit ${ran.code}`

      return yield* new UpdateError({ message: `could not read ${shown}: ${detail}` })
    }

    const version = versionFromView(ran.stdout)

    if (version !== undefined) named.push(version)
  }

  return { kind: "npm", version: yield* newestOrFail(channel, shown, named) } as const
})

const githubLatest = (channel: Channel, root: string) =>
  Effect.gen(function* () {
    const url = channel === "stable" ? `${root}/latest/download/version` : `${root}.atom`
    const listed = yield* read(url, text)

    const versions =
      channel === "stable" ? [listed.trim()] : [...listed.matchAll(/\/releases\/tag\/v([^"<\s]+)/g)].map((m) => m[1]!)

    const version = yield* newestOrFail(channel, url, versions)

    return { kind: "curl", version, releases: `${root}/download/v${version}` } as const
  })

const curlLatest = (channel: Channel, share: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const recorded = yield* fs.readFileString(`${share}/releases`).pipe(Effect.orElseSucceed(() => ""))

    return yield* githubLatest(channel, (recorded.trim() || GITHUB_RELEASES).replace(/\/+$/, ""))
  })

export const latestOf = Effect.fn("Release.latestOf")(function* (method: InstallMethod, channel: Channel) {
  return method.kind === "npm" ? yield* npmLatest(channel, method.path) : yield* curlLatest(channel, method.share)
})
