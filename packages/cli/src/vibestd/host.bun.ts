import { dlopen, FFIType } from "bun:ffi"
import fs from "node:fs"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { MACHINE_ID_FILES, readHostId } from "@vibest/core/identity"
import { messageOf } from "@vibest/schema/error"
import { type Host, LockFailed } from "@vibest/server/serve"
import { Effect, Queue, Stream } from "effect"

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

const lock: Host["lock"] = (file) =>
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

export const hostId = readHostId(
  process.platform === "darwin"
    ? { ioreg, files: [] }
    : { files: process.platform === "linux" ? MACHINE_ID_FILES : [] },
).pipe(Effect.provide(BunServices.layer))

const signals: Host["signals"] = Stream.callback<string>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const onSignal = (signal: string) => void Queue.offerUnsafe(queue, signal)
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
  ),
)

export const server: Host = {
  lock,
  signals,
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
