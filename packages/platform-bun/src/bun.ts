import { dlopen, FFIType } from "bun:ffi"
import fs from "node:fs"
import fsPromises from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { BunHttpServer, BunRuntime, BunServices, BunSocket } from "@effect/platform-bun"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { HttpConnector } from "@vibest/client/client"
import { stdioSocket } from "@vibest/client/pipe"
import { SocketConnector } from "@vibest/client/socket-connector"
import { nodeUnixHttpClient } from "@vibest/client/unix-http.node"
import { CodeModeRuntime } from "@vibest/codemode/service"
import { App } from "@vibest/core/app"
import { AttentionUi } from "@vibest/core/attention/ui"
import { CodeMode } from "@vibest/core/codemode"
import { PRIVATE_FILE, SQL_NAMES } from "@vibest/core/database/database"
import { knownMigrations } from "@vibest/core/database/migration"
import { DatabaseOpenFailed, inspectSchema, SchemaMismatch } from "@vibest/core/database/schema.sql"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Identity, MACHINE_ID_FILES, readHostId } from "@vibest/core/identity"
import { Link } from "@vibest/core/machine/link"
import { Mcp as CoreMcp } from "@vibest/core/mcp"
import { Builtins, builtinsNode, PluginLoader, pluginLoaderNode } from "@vibest/core/plugin"
import { type Liveness, livenessOf, Processes, validPid } from "@vibest/core/runtime/processes"
import { Runtimes } from "@vibest/core/runtime/registry"
import { UserPlatform } from "@vibest/core/session/system-prompt"
import * as HerdrBun from "@vibest/herdr-sdk/bun"
import { Mcp } from "@vibest/mcp/index"
import * as VibestPlugin from "@vibest/plugin"
import { pre } from "@vibest/plugin-builtins"
import * as VibestPluginBuiltin from "@vibest/plugin/builtin"
import * as VibestPluginHost from "@vibest/plugin/host"
import { diagnose, parseConfigText } from "@vibest/schema/config-file"
import { messageOf } from "@vibest/schema/error"
import { Layout, UserUid } from "@vibest/schema/layout"
import { VibestApiTools } from "@vibest/server/codemode/vibest-api-tools"
import { HeapDump } from "@vibest/server/heap-dump"
import { Kind } from "@vibest/server/machine/kind"
import { Line } from "@vibest/server/machine/line"
import { Load } from "@vibest/server/machine/load"
import { type Host, LockFailed } from "@vibest/server/serve"
import * as Server from "@vibest/server/server"
import * as TcpListener from "@vibest/server/tcp-listener"
import { UpdateCheck } from "@vibest/server/update-check"
import { LayerNode } from "@vibest/util/layer-node"
import * as effect from "effect"
import {
  Cause,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Predicate,
  Queue,
  Schedule,
  type Scope,
  Stdio,
  Stream,
} from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { FetchHttpClient, type HttpClient } from "effect/http"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { SqlError } from "effect/sql"

import * as AttentionUiWorker from "./attention-ui.ts"
import { removeEmptyDirectory } from "./empty-directory.ts"
import { layer as hostKind } from "./host-kind.ts"
import { layer as hostSample } from "./host-sample.ts"
import { graph, pluginLoads, packageName, watch } from "./plugin-source.ts"

const readOnDemand = (handle: fsPromises.FileHandle) =>
  Effect.flatMap(
    Effect.promise(() => handle.read(Buffer.alloc(4096)).catch(() => ({ bytesRead: 0, buffer: Buffer.alloc(0) }))),
    ({ bytesRead, buffer }) =>
      bytesRead === 0 ? Cause.done() : Effect.succeed([buffer.subarray(0, bytesRead)] as const),
  )

const terminalUntilGone = Stream.scoped(
  Stream.fromPull(
    Effect.map(
      Effect.acquireRelease(
        Effect.promise(() => fsPromises.open("/dev/stdin")),
        (handle) => Effect.promise(() => handle.close()),
      ),
      readOnDemand,
    ),
  ),
)

const unrefStdio = Layer.effect(
  Stdio.Stdio,
  Effect.map(Stdio.Stdio, (bun) =>
    Stdio.make({
      ...bun,
      stdin: Stream.suspend(() =>
        process.stdin.isTTY
          ? terminalUntilGone
          : Stream.ensuring(
              bun.stdin,
              Effect.sync(() => process.stdin.unref?.()),
            ),
      ),
    }),
  ),
).pipe(Layer.provide(BunServices.layer))

const user = Layer.succeed(UserPlatform, {
  uid: process.getuid?.(),
  lstat: async (file) => {
    const st = await fsPromises.lstat(file)

    return { symlink: st.isSymbolicLink(), directory: st.isDirectory(), uid: st.uid, mode: st.mode }
  },
})

const filesystem = Layer.effect(FileSystem.FileSystem, Effect.map(FileSystem.FileSystem, removeEmptyDirectory)).pipe(
  Layer.provide(BunServices.layer),
)

const platform = Layer.mergeAll(
  BunServices.layer,
  filesystem,
  Digest.layerWebCrypto,
  SecureRandom.layerWebCrypto,
  FetchHttpClient.layer,
  Layer.succeed(FetchHttpClient.Fetch, globalThis.fetch),
  unrefStdio,
  HerdrBun.layerSocketConnector,
  Layer.succeed(SocketConnector.Service, (endpoint) => BunSocket.makeNet({ path: endpoint })),
  Layer.succeed(UserUid, process.getuid?.()),
  Layer.succeed(HttpConnector.Service, nodeUnixHttpClient),
  user,
)

const sqliteLayer = (filename: string, readonly: boolean) =>
  SqliteClient.layer({ filename, readonly, disableWAL: true, ...SQL_NAMES })

const privateDatabase = (filename: string) =>
  Effect.tryPromise({
    try: async () => {
      if (process.platform === "win32") return

      if (!fs.existsSync(filename)) fs.closeSync(fs.openSync(filename, "a", PRIVATE_FILE))
      await fsPromises.chmod(filename, PRIVATE_FILE)

      for (const suffix of ["-wal", "-shm"]) {
        try {
          await fsPromises.chmod(filename + suffix, PRIVATE_FILE)
        } catch (error) {
          if (!Predicate.hasProperty(error, "code") || error.code !== "ENOENT") throw error
        }
      }
    },
    catch: (e) => new DatabaseOpenFailed({ file: filename, message: messageOf(e) }),
  })

const INSPECT_RETRY = Schedule.spaced("10 millis").pipe(Schedule.upTo({ duration: "5 seconds" }))

const inspectFile = (filename: string, known: ReadonlySet<string> = knownMigrations()) =>
  inspectSchema(known).pipe(
    Effect.provide(sqliteLayer(filename, true)),
    Effect.scoped,
    Effect.retry({
      while: (error) =>
        SqlError.isSqlError(error) &&
        (Predicate.isTagged(error.reason, "LockTimeoutError") || Predicate.isTagged(error.reason, "ConnectionError")),
      schedule: INSPECT_RETRY,
    }),
    Effect.mapError((e) =>
      e instanceof SchemaMismatch
        ? new SchemaMismatch({
            version: e.version,
            applicationId: e.applicationId,
            ...(e.detail !== undefined && { detail: e.detail }),
            ...(e.older !== undefined && { older: e.older }),
            ...(e.unknownMigration !== undefined && { unknownMigration: e.unknownMigration }),
            ...(e.missingMigration !== undefined && { missingMigration: e.missingMigration }),
            file: filename,
          })
        : new DatabaseOpenFailed({ file: filename, message: e.message }),
    ),
  )

export const sqlite = (filename: string, known?: ReadonlySet<string>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      if (filename !== ":memory:") {
        const existed = yield* Effect.promise(() => Bun.file(filename).exists())

        if (existed) yield* inspectFile(filename, known)
        yield* privateDatabase(filename)
      }

      return sqliteLayer(filename, false)
    }),
  )

export const runMain = BunRuntime.runMain

type ModuleExports = Bun.OnLoadResultObject["exports"]

const publicModules = new Map<string, ModuleExports>([
  ["@vibest/plugin", VibestPlugin],
  ["effect", effect],
  ...Object.entries(effect).flatMap(([name, value]): ReadonlyArray<readonly [string, ModuleExports]> =>
    /^[A-Z]/.test(name) && Predicate.isObject(value) ? [[`effect/${name}`, value]] : [],
  ),
])

const builtinModules = new Map<string, ModuleExports>([
  ...publicModules,
  ["@vibest/plugin/builtin", VibestPluginBuiltin],
  ["@vibest/plugin/host", VibestPluginHost],
  ["effect/process/ChildProcess", ChildProcess],
  ["effect/process/ChildProcessSpawner", ChildProcessSpawner],
])

const testBuiltins = (process.env.VIBEST_TEST_BUILTINS ?? "")
  .split(path.delimiter)
  .filter((dir) => dir !== "" && fs.existsSync(dir))
  .map((dir) => fs.realpathSync(dir))

const publicPackages: ReadonlySet<string> = new Set(publicModules.keys().map(packageName))

const builtinPackages: ReadonlySet<string> = new Set(builtinModules.keys().map(packageName))

const underTestBuiltins = (file: string) =>
  testBuiltins.some((dir) => file.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep))

const isTestBuiltin = (file: string) => underTestBuiltins(fs.realpathSync(file))

const TEST_BUILTIN = "vibest-test-builtin:"

const BUILTIN_IMPORT = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])(effect(?:\/[A-Za-z/]+)?|@vibest\/plugin\/[a-z]+)\2/g

const SOURCE = /\.([cm]?[jt]sx?)(\?.*)?$/

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const loaderOf = (extension: string) =>
  extension.includes("ts") ? (extension.endsWith("x") ? "tsx" : "ts") : extension.endsWith("x") ? "jsx" : "js"

const withTestBuiltins = (build: Bun.PluginBuilder) => {
  if (testBuiltins.length === 0) return

  for (const [name, value] of builtinModules)
    build.module(TEST_BUILTIN + name, () => ({ exports: value, loader: "object" }))

  const filter = new RegExp(
    `^(${testBuiltins.map((dir) => escaped(dir + path.sep)).join("|")})(?!.*/node_modules/).*${SOURCE.source}`,
  )

  build.onLoad({ filter }, (args) => {
    const file = args.path.replace(/\?.*$/, "")

    return {
      contents: fs
        .readFileSync(file, "utf8")
        .replace(BUILTIN_IMPORT, (whole, before: string, quote: string, name: string) =>
          builtinModules.has(name) ? before + quote + TEST_BUILTIN + name + quote : whole,
        ),
      loader: loaderOf(SOURCE.exec(file)?.[1] ?? "ts"),
    }
  })
}

export const parseJsonc = (text: string) => parseConfigText(text)

export const makePluginLoader = (): PluginLoader["Service"] => {
  const { keyLocalImports, load } = pluginLoads()
  let mapped = false

  return {
    prepare: Effect.sync(() => {
      if (mapped) return
      mapped = true
      Bun.plugin({
        name: "vibest-plugin-runtime",
        setup(build) {
          const object = (exports: ModuleExports) => () => ({ exports, loader: "object" as const })

          for (const [name, value] of publicModules) build.module(name, object(value))
          keyLocalImports(build)
          withTestBuiltins(build)
        },
      })
    }),
    parseJsonc,
    graph: (entry) => graph(entry, isTestBuiltin(entry) ? builtinPackages : publicPackages),
    builtin: isTestBuiltin,
    rejections: Stream.callback<unknown>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const rejected: NodeJS.UnhandledRejectionListener = (reason) => void Queue.offerUnsafe(queue, reason)

          process.on("unhandledRejection", rejected)

          return rejected
        }),
        (rejected) => Effect.sync(() => void process.off("unhandledRejection", rejected)),
      ),
    ),
    load,
    watch,
  }
}

const darwinLibc =
  process.platform === "darwin"
    ? dlopen("libc.dylib", {
        sysctl: {
          args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u64],
          returns: FFIType.i32,
        },
      }).symbols
    : undefined

const CTL_KERN = 1
const KERN_PROC = 14
const KERN_PROC_PID = 1
const KINFO_PROC_BYTES = 648
const KINFO_PROC_P_STAT_AT = 36
const SZOMB = 5

const darwinZombie = (sysctl: NonNullable<typeof darwinLibc>["sysctl"], pid: number) => {
  const info = new Uint8Array(KINFO_PROC_BYTES)
  const size = new BigUint64Array([BigInt(KINFO_PROC_BYTES)])
  const query = new Int32Array([CTL_KERN, KERN_PROC, KERN_PROC_PID, pid])

  return (
    sysctl(query, query.length, info, size, null, 0) === 0 &&
    size[0] === BigInt(KINFO_PROC_BYTES) &&
    info[KINFO_PROC_P_STAT_AT] === SZOMB
  )
}

const STAT_NUM_THREADS_AT = 17

const linuxZombie = (pid: number) => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8")
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ")

    return fields[0] === "Z" && fields[STAT_NUM_THREADS_AT] === "1"
  } catch {
    return false
  }
}

const isZombie = (pid: number) => (darwinLibc ? darwinZombie(darwinLibc.sysctl, pid) : linuxZombie(pid))

export const liveness = (pid: number): Liveness => {
  const seen = livenessOf(() => process.kill(pid, 0))

  return seen === "alive" && isZombie(pid) ? "exited" : seen
}

const terminate = (pid: number) => {
  if (!validPid(pid)) return
  process.kill(pid, "SIGTERM")
}

const processes: Processes.ProcessPlatform["Service"] = {
  liveness,
  terminate,
  pid: process.pid,
  uid: process.getuid?.(),
}

const LIBC_SPEC = {
  flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
} as const

const LIBC_CANDIDATES =
  process.platform === "darwin"
    ? ["libc.dylib"]
    : ["libc.so.6", "libc.musl-x86_64.so.1", "libc.musl-aarch64.so.1", "libc.so"]

const openLibc = () => {
  for (const name of LIBC_CANDIDATES) {
    try {
      return dlopen(name, LIBC_SPEC).symbols
    } catch {}
  }

  throw new Error(`could not open libc (tried ${LIBC_CANDIDATES.join(", ")})`)
}

const LOCK_EX_NB = 2 | 4

const lockFailed = (file: string) => (cause: unknown) => new LockFailed({ file, message: messageOf(cause) })

export const lock: Host["lock"] = (file) =>
  Effect.acquireRelease(
    Effect.try({
      try: () => {
        const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600)

        try {
          if (openLibc().flock(fd, LOCK_EX_NB) === 0) {
            fs.fchmodSync(fd, 0o600)

            return fd
          }
        } catch (cause) {
          fs.closeSync(fd)
          throw cause
        }

        fs.closeSync(fd)

        return undefined
      },
      catch: lockFailed(file),
    }),
    (fd) =>
      Effect.sync(() => {
        if (fd === undefined) return

        try {
          fs.ftruncateSync(fd, 0)
        } finally {
          fs.closeSync(fd)
        }
      }),
  ).pipe(
    Effect.map((fd) =>
      fd === undefined
        ? undefined
        : (text: string) =>
            Effect.try({
              try: () => {
                fs.ftruncateSync(fd, 0)
                fs.writeSync(fd, text, 0)
              },
              catch: lockFailed(file),
            }),
    ),
  )

const ioreg = Effect.tryPromise((signal) =>
  new Response(
    Bun.spawn(["ioreg", "-rd1", "-c", "IOPlatformExpertDevice"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      signal,
    }).stdout,
  ).text(),
)

const hostId = readHostId(
  process.platform === "darwin"
    ? { ioreg, files: [] }
    : { files: process.platform === "linux" ? MACHINE_ID_FILES : [] },
).pipe(Effect.provide(BunServices.layer))

const theExitSaysWhyTheLineEnded = () => undefined

const transport: Line.MachineTransport["Service"] = (argv) =>
  Effect.acquireRelease(
    Effect.try({
      try: () => Bun.spawn([...argv], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env } }),
      catch: (e) => (e instanceof Error ? e : new Error(String(e))),
    }),
    (proc) => Effect.sync(() => proc.kill()),
  ).pipe(
    Effect.flatMap((proc) => {
      const stderr = new Response(proc.stderr).text().catch(() => "")
      const exited = Effect.promise(async () => ({ code: (await proc.exited) ?? undefined, stderr: await stderr }))

      const writable = new WritableStream<Uint8Array>({
        write: (chunk) =>
          Promise.resolve()
            .then(async () => {
              proc.stdin.write(chunk)
              await proc.stdin.flush()
            })
            .catch(theExitSaysWhyTheLineEnded),
        close: async () => {
          await proc.stdin.end()
        },
      })

      return Effect.map(stdioSocket({ readable: proc.stdout, writable }), (socket) => ({ socket, exited }))
    }),
  )

const dropEnv = (names: ReadonlyArray<string>) => {
  for (const name of names) delete process.env[name]
}

export const services = platform

export const httpServer = (path: string) =>
  BunHttpServer.layerServer({ unix: path, idleTimeout: 0, gracefulShutdownTimeout: Duration.zero })

const platformNode = LayerNode.make({ name: "vibest/Platform", layer: platform, deps: [] })

export const replacements: LayerNode.Replacements = [
  PlatformNode.fileSystem.replace(platformNode),
  PlatformNode.path.replace(platformNode),
  PlatformNode.digest.replace(platformNode),
  PlatformNode.secureRandom.replace(platformNode),
  PlatformNode.childProcessSpawner.replace(platformNode),
  PlatformNode.fetch.replace(platformNode),
  PlatformNode.sqlClientLayer.replace(
    LayerNode.make({
      name: "vibest/Sqlite",
      layer: Layer.unwrap(
        Effect.map(Layout, (layout) => Layer.succeed(PlatformNode.SqlClientLayer, sqlite(layout.database))),
      ),
      deps: [PlatformNode.layout],
    }),
  ),
  Line.machineTransportNode.replace(Layer.succeed(Line.MachineTransport, transport)),
  Link.node.replace(Line.node),
  pluginLoaderNode.replace(Layer.sync(PluginLoader, makePluginLoader)),
  builtinsNode.replace(
    LayerNode.make({
      name: "vibest/Builtins",
      layer: Layer.effect(
        Builtins,
        Effect.flatMap(Layout, (layout) =>
          pre(
            layout.home,
            (text) => diagnose(parseConfigText(text)).defaultHarness,
            (file) => fs.readFileSync(file, "utf8"),
          ),
        ),
      ),
      deps: [
        PlatformNode.fileSystem,
        PlatformNode.path,
        PlatformNode.digest,
        PlatformNode.layout,
        PlatformNode.childProcessSpawner,
      ],
    }),
  ),
  Runtimes.hostEnvNode.replace(Layer.succeed(Runtimes.HostEnv, { drop: dropEnv })),
  Processes.processPlatformNode.replace(Layer.succeed(Processes.ProcessPlatform, processes)),
  Server.httpServerLayer.replace(
    LayerNode.make({
      name: "vibest/HttpServer/unix",
      layer: Layer.unwrap(
        Effect.map(Layout, (layout) => Layer.succeed(Server.HttpServerLayer, httpServer(layout.socket))),
      ),
      deps: [PlatformNode.layout],
    }),
  ),
  TcpListener.listenerLayer.replace(
    Layer.succeed(
      TcpListener.ListenerLayer,
      BunHttpServer.layerServer({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        gracefulShutdownTimeout: Duration.zero,
      }),
    ),
  ),
  Identity.hostFactsNode.replace(
    Layer.succeed(Identity.HostFacts, { name: os.hostname(), id: hostId, pid: process.pid }),
  ),
  Kind.hostKindNode.replace(
    LayerNode.make({
      service: Kind.HostKind,
      layer: hostKind,
      deps: [PlatformNode.fileSystem, PlatformNode.childProcessSpawner],
    }),
  ),
  Load.hostSampleNode.replace(
    LayerNode.make({
      service: Load.HostSample,
      layer: hostSample,
      deps: [PlatformNode.fileSystem, PlatformNode.childProcessSpawner],
    }),
  ),
  CoreMcp.node.replace(Mcp.node),
  CodeMode.hostNode.replace(Layer.succeed(CodeMode.Host, () => CodeModeRuntime.make())),
  AttentionUi.compilerNode.replace(AttentionUiWorker.layer),
  VibestApiTools.httpConnectorNode.replace(platformNode),
  CodeMode.builtinToolsNode.replace(VibestApiTools.node),
  HeapDump.snapshotNode.replace(
    Layer.succeed(HeapDump.Snapshot, () => new Uint8Array(Bun.generateHeapSnapshot("v8", "arraybuffer"))),
  ),
]

export const app = (info: App.Interface) => App.node.replace(Layer.succeed(App.Service, info))

export const updateCheck = (
  construct: Effect.Effect<
    UpdateCheck.Interface,
    never,
    Scope.Scope | HttpClient.HttpClient | FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
  >,
) =>
  UpdateCheck.node.replace(
    LayerNode.make({
      service: UpdateCheck.Service,
      layer: Layer.effect(UpdateCheck.Service, construct),
      deps: [PlatformNode.httpClient, PlatformNode.fileSystem, PlatformNode.childProcessSpawner],
    }),
  )

const onSignals: Host["onSignals"] = (onSignal) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const hangup = () => process.kill(process.pid, "SIGTERM")
      const interactive = process.stdin.isTTY || process.stdout.isTTY
      process.on("SIGTERM", onSignal)
      process.on("SIGINT", onSignal)

      if (interactive) process.on("SIGHUP", hangup)

      return () => {
        process.off("SIGTERM", onSignal)
        process.off("SIGINT", onSignal)
        process.off("SIGHUP", hangup)
      }
    }),
    (off) => Effect.sync(off),
  ).pipe(Effect.asVoid)

export const server: Host = {
  lock,
  onSignals,
  exit: (code) => Effect.sync(() => process.exit(code)),
}

const resolveCompiledSelf = (execPath: string): string => {
  if (path.basename(execPath) !== "vibestd") return execPath
  const dir = path.dirname(execPath)
  const packaged = path.basename(dir) === "libexec" ? path.resolve(dir, "..", "bin", "vibest") : undefined

  if (packaged && fs.existsSync(packaged)) return packaged
  const sibling = path.join(dir, "vibest")

  if (fs.existsSync(sibling)) return sibling

  return execPath
}

export const selfCommand: ReadonlyArray<string> =
  process.argv[1] === undefined || process.argv[1].startsWith("/$bunfs/")
    ? [resolveCompiledSelf(process.execPath)]
    : [process.execPath, process.argv[1]]

export { ConnectFailed, servePipe, type PipeStdio } from "./pipe-server.ts"
