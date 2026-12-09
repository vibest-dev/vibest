import fs from "node:fs/promises"
import http from "node:http"
import path from "node:path"

import { Predicate } from "effect"

import { LOG_KEEP_BYTES, LOG_MAX_BYTES } from "../../../packages/client/src/logging.ts"
import { PROTOCOL } from "../../../packages/schema/src/version.ts"
import type { Check } from "../check.ts"
import { buildProbed, growth, mb, Meter, type Sample, settle, workload } from "../memory/measure.ts"
import { alive, compiledCli, expect, needs, until, type World } from "../world.ts"

const MEMORY_BUDGET = 100 * 1024 * 1024
const NATURAL_BUDGET = 120 * 1024 * 1024

type HeapSnapshot = {
  readonly snapshot?: { readonly meta?: object; readonly node_count?: number; readonly edge_count?: number }
  readonly nodes?: ReadonlyArray<number>
  readonly edges?: ReadonlyArray<number>
  readonly strings?: ReadonlyArray<string>
}

type ServerStatus = { status: string; pid?: number | null; version?: string; socket: string; log: string }

const running = (w: World) => w.json<ServerStatus>(["server", "status"])

const raw = (
  w: World,
  request: {
    readonly method: string
    readonly path: string
    readonly headers?: Record<string, string>
    readonly body?: string
  },
) =>
  new Promise<{ readonly status: number; readonly body: string }>((resolve, reject) => {
    const req = http.request(
      {
        socketPath: path.join(w.vibestHome, "vibest.sock"),
        method: request.method,
        path: request.path,
        headers: request.headers,
      },
      (res) => {
        let body = ""
        res.on("data", (chunk: Buffer) => {
          body += chunk.toString()
        })
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, body })
        })
      },
    )

    req.on("error", reject)
    req.setTimeout(5_000, () => {
      req.destroy()
      reject(new Error("no reply in 5 s"))
    })

    if (request.body !== undefined) req.write(request.body)
    req.end()
  })

const hungTeardownPlugin = `import { Plugin } from "@vibest/plugin/effect"
import { Effect } from "effect"
export default Plugin.define({ id: "hung-teardown", effect: () => Effect.addFinalizer(() => Effect.never) })
`

const startWithHungPlugin = async (w: World) => {
  const file = path.join(w.vibestHome, "plugins", "hung-teardown.ts")
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, hungTeardownPlugin)
  await w.freshServer()
  await until("the hung-teardown plugin active", async () => (await w.activePlugins()).includes("hung-teardown"))

  return (await running(w)).pid!
}

const logOf = (w: World) => fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8")

const exitsAtDeadline = async <A>(w: World, pid: number, stop: () => Promise<A>) => {
  const logged = (await logOf(w)).length
  const t0 = Date.now()
  await stop()
  await until("vibestd exited", () => !alive(pid), 20_000)
  const took = Date.now() - t0
  expect(took >= 9_000 && took <= 14_000, `vibestd exited ${took} ms after the stop; the deadline is 10 s plus a flush`)
  const said = (await logOf(w)).slice(logged)
  expect(
    /shutdown deadline exceeded[\s\S]*vibest\/Plugins/.test(said),
    `the log does not name the layer still releasing: ${said.slice(-1500)}`,
  )
}

const checks: ReadonlyArray<Check> = [
  {
    id: "D1",
    covers: ["D2", "D3", "D4"],
    title:
      "D1 vibest status and vibest server status without a vibestd report it not running and start nothing; D2 server start starts vibestd in the background; a second server start starts no other; D3 a foreground vibestd while one runs does not take over: it says so and exits; the first keeps running; D4 server restart when idle replaces vibestd",
    run: async (w) => {
      {
        const stopped = await running(w)
        expect(
          stopped.status === "not running" &&
            stopped.socket.endsWith("vibest.sock") &&
            stopped.log.endsWith("vibestd.log"),
          `server status before any start: ${JSON.stringify(stopped)}`,
        )
        const overall = await w.json<{ server: { status: string } }>(["status"])
        expect(overall.server.status === "not running", `status before any start: ${JSON.stringify(overall)}`)
        expect((await w.serverPid()) === undefined, "a vibestd.pid appeared")
      }

      {
        await w.ok(["server", "start"])
        const first = await running(w)
        expect(
          first.status === "running" && Predicate.isNumber(first.pid) && Predicate.isString(first.version),
          `not running: ${JSON.stringify(first)}`,
        )
        await w.ok(["server", "start"])
        const second = await running(w)
        expect(second.pid === first.pid, `pid changed: ${first.pid} → ${second.pid}`)
        expect((await w.serverPid()) === first.pid, "vibestd.pid does not name the running vibestd")
      }

      {
        const before = (await running(w)).pid
        const r = await w.run(w.repository, [compiledCli], { timeoutMs: 15_000 })
        const log = await fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8").catch(() => "")
        expect(
          r.code === 0 && log.includes("already running"),
          `second vibestd: ${r.code} ${r.stdout}${r.stderr}\n${log.slice(-500)}`,
        )
        expect((await running(w)).pid === before, "the first vibestd changed")
      }

      {
        const before = (await running(w)).pid!
        {
          const r = await w.tty(["server", "restart"], "y\n")
          expect(r.code === 0, `server restart exited ${r.code}: ${r.stdout}${r.stderr}`)
        }

        await until("a new vibestd", async () => {
          const d = await running(w)

          return d.status === "running" && d.pid !== before
        })
      }
    },
  },
  {
    id: "D11",
    title:
      "D11 vibestd whose plugin teardown never ends exits at the shutdown deadline after SIGTERM and after a stop request, logging the layer still releasing; server restart onto a new vibestd still goes through",
    run: async (w) => {
      {
        const pid = await startWithHungPlugin(w)
        await exitsAtDeadline(w, pid, async () => process.kill(pid, "SIGTERM"))
      }

      {
        const pid = await startWithHungPlugin(w)

        const info = JSON.parse(await fs.readFile(path.join(w.vibestHome, "vibestd.pid"), "utf8")) as {
          instance: string
        }

        await exitsAtDeadline(w, pid, async () => {
          const reply = await raw(w, {
            method: "POST",
            path: "/api/server/stop",
            headers: {
              "content-type": "application/json",
              "vibest-protocol": String(PROTOCOL),
              "vibest-caller": "cli",
            },
            body: JSON.stringify({ instance: info.instance }),
          })

          expect(reply.status === 200, `server.stop was refused: ${JSON.stringify(reply)}`)
        })
      }

      {
        const before = await startWithHungPlugin(w)
        const r = await w.tty(["server", "restart"], "y\n", { timeoutMs: 120_000 })
        expect(r.code === 0, `server restart exited ${r.code}: ${r.stdout}${r.stderr}`)
        await until("a new vibestd answers", async () => {
          const d = await running(w)

          return d.status === "running" && d.pid !== before
        })
        await until("the old vibestd gone", () => !alive(before), 20_000)
      }
    },
  },
  {
    id: "D13",
    title:
      "D13 server stop stops vibestd and leaves vibestd.pid naming no live vibestd; a second server stop says vibestd is not running and exits 0",
    run: async (w) => {
      await w.ok(["server", "start"])
      const pid = (await running(w)).pid!
      const stopped = await w.vibest(["server", "stop"])
      expect(
        stopped.code === 0 && stopped.stdout.includes("vibestd stopped"),
        `server stop: ${stopped.code} ${stopped.stdout}${stopped.stderr}`,
      )
      await until("the stopped vibestd exited", () => !alive(pid), 20_000)
      expect((await running(w)).status === "not running", "server status still says running")
      const again = await w.vibest(["server", "stop"])
      expect(
        again.code === 0 && again.stdout.includes("not running"),
        `second server stop: ${again.code} ${again.stdout}${again.stderr}`,
      )
    },
  },
  {
    id: "D5",
    title: "a request without the protocol header, or an old one, is refused",
    run: async (w) => {
      await w.ok(["server", "start"])

      for (const headers of [undefined, { "vibest-protocol": "0" }]) {
        const reply = await raw(w, {
          method: "GET",
          path: "/api/session",
          ...(headers && { headers }),
        })

        expect(reply.status === 409 && reply.body.includes("ProtocolRejected"), `not refused: ${JSON.stringify(reply)}`)
      }

      expect((await running(w)).status === "running", "vibestd stopped answering")
    },
  },
  {
    id: "D6",
    title: "a caller claiming a session that does not exist is refused",
    run: async (w) => {
      await w.ok(["server", "start"])
      const r = await w.vibest(["list"], { env: { VIBEST_SESSION_ID: "deadbeef" } })
      expect(r.code !== 0, `list as an unknown session exited 0: ${r.stdout}`)
      expect(/InvalidCaller|Forbidden|SessionNotFound/.test(r.stderr), `unexpected refusal: ${r.stderr}`)
    },
  },
  {
    id: "D12",
    title:
      "D12 vibestd writes vibestd.log itself without a line per request, and a start over a log larger than 10 MiB keeps the last 5 MiB from a line boundary",
    run: async (w) => {
      await w.freshServer()
      const log = path.join(w.vibestHome, "vibestd.log")
      await until("vibestd wrote its log", async () =>
        (await fs.readFile(log, "utf8").catch(() => "")).includes("level="),
      )
      await w.stopServer()
      const old = await w.serverPid()
      expect(old === undefined || !alive(old), `vibestd ${old} still alive`)
      const line = `${"x".repeat(127)}\n`
      const lines = Math.ceil((LOG_MAX_BYTES + 1) / line.length)
      await fs.writeFile(log, `HEAD-LOG-TRIM-MARKER\n${line.repeat(lines)}TAIL-LOG-TRIM-MARKER\n`)
      expect((await fs.stat(log)).size > LOG_MAX_BYTES, "the planted log is not over the trim point")
      await w.ok(["server", "start"])
      await until("vibestd wrote after the trim", async () => {
        const text = await fs.readFile(log, "utf8").catch(() => "")

        return (
          text.includes("level=") &&
          !text.includes("HEAD-LOG-TRIM-MARKER") &&
          Buffer.byteLength(text) <= LOG_KEEP_BYTES + 256 * 1024
        )
      })
      const after = await fs.readFile(log, "utf8")
      expect(!after.includes("HEAD-LOG-TRIM-MARKER"), "the head of the large log survived the start")
      expect(after.includes("TAIL-LOG-TRIM-MARKER"), "the tail of the large log was dropped")
      expect(
        Buffer.byteLength(after) <= LOG_KEEP_BYTES + 256 * 1024,
        `trimmed log is ${Buffer.byteLength(after)} bytes`,
      )
      expect(
        /^(?:x{127}|TAIL-LOG-TRIM-MARKER)\n/.test(after),
        `trimmed log does not start on a line: ${after.slice(0, 40)}`,
      )
      const tailAt = after.indexOf("TAIL-LOG-TRIM-MARKER")
      expect(after.indexOf("level=", tailAt) > tailAt, "vibestd wrote nothing after the kept tail")
      await w.ok(["status"])
      await w.stopServer()
      const segment = (await logOf(w)).slice((await logOf(w)).indexOf("TAIL-LOG-TRIM-MARKER"))
      expect(!/http\.url=\S+ http\.status=2/.test(segment), "vibestd logged a request it answered")
    },
  },
  {
    id: "D14",
    title: "D14 vibest doctor shows the requests vibestd answered since it started, with method, route and status",
    run: async (w) => {
      await w.ok(["server", "start"])
      await w.ok(["status"])
      const doctor = await w.vibest(["doctor"])
      const section = doctor.stdout.split("Requests since vibestd started (most frequent)\n")[1] ?? ""
      expect(/\d+ {2}GET \/api\/server\/ping 200\n/.test(section), `doctor shows no request counts: ${doctor.stdout}`)
    },
  },
  {
    id: "D15",
    title:
      "D15 vibestd keeps to its memory budget: with a Pi entry session on herdr-core and five cycles of three Pi sessions started, sent two messages each and archived, vibestd's footprint after a full collection stays under 100 MB, its footprint as read without a collection under 120 MB, and from the second cycle on its live objects and JavaScript heap do not grow (median change per cycle)",
    run: async (w, evidence) => {
      needs("pi", "hc")
      const binary = path.join(w.root, "vibestd-probed")
      await buildProbed(binary)
      const meter = await Meter.create(w, binary)
      const work = await workload(w, meter)

      try {
        await settle(w, work.repo)
        await meter.sample("entry session")
        const ends: Array<Sample> = []

        for (let c = 1; c <= 5; c++) {
          const ids = await work.start(3)
          await settle(w, work.repo)
          await work.send(ids, 2)
          await work.archive(ids)
          await settle(w, work.repo)
          ends.push(await meter.sample(`cycle ${c}`))
        }

        await fs.writeFile(path.join(evidence, "D15-memory.json"), JSON.stringify(meter.samples, null, 1))
        const steady = ends.slice(1)
        const objects = growth(steady.map((s) => s.objects))
        const heap = growth(steady.map((s) => s.heap))
        const last = ends.at(-1)!

        const shown = meter.samples.map(
          (s) =>
            `${s.label}: ${mb(s.footprint)} MB (${mb(s.natural)} MB before collection), heap ${mb(s.heap)} MB, ${s.objects} objects`,
        )

        expect(objects <= 500, `live objects grow by ${Math.round(objects)} per cycle: ${shown.join("; ")}`)
        expect(heap <= 1_048_576, `the JavaScript heap grows by ${mb(heap)} MB per cycle: ${shown.join("; ")}`)
        expect(
          last.footprint <= MEMORY_BUDGET,
          `vibestd's footprint after the workload is ${mb(last.footprint)} MB, over ${mb(MEMORY_BUDGET)} MB: ${shown.join("; ")}`,
        )
        expect(
          Math.max(...meter.samples.map((s) => s.natural)) <= NATURAL_BUDGET,
          `vibestd's footprint without a collection reached ${mb(Math.max(...meter.samples.map((s) => s.natural)))} MB, over ${mb(NATURAL_BUDGET)} MB: ${shown.join("; ")}`,
        )
      } finally {
        await work.stop()
      }
    },
  },
  {
    id: "D16",
    title:
      "D16 vibest api debug.heapDump writes a valid owner-only V8 heap snapshot to a 0700 heap folder (narrowed again on each dump, refused when a symlink) or to a given absolute path and refuses an existing file (HeapSnapshotExists) and a missing folder (HeapSnapshotUnwritable)",
    run: async (w) => {
      await w.ok(["server", "start"])
      const mode = async (file: string) => (await fs.stat(file)).mode & 0o777

      const heapDump = async (...file: Array<string>) =>
        (JSON.parse(await w.ok(["api", "debug.heapDump", ...file.flatMap((f) => ["--path", f])])) as { path: string })
          .path

      const snapshotAt = async (file: string) => {
        expect((await mode(file)) === 0o600, `${file} has mode ${(await mode(file)).toString(8)}`)
        const parsed = JSON.parse(await fs.readFile(file, "utf8")) as HeapSnapshot
        expect(
          Predicate.isObject(parsed.snapshot?.meta) &&
            Predicate.isNumber(parsed.snapshot.node_count) &&
            parsed.snapshot.node_count > 0 &&
            Array.isArray(parsed.nodes) &&
            Array.isArray(parsed.edges) &&
            Array.isArray(parsed.strings),
          `${file} is not a heap snapshot: ${Object.keys(parsed).join(", ")}`,
        )
      }

      {
        const written = await heapDump()
        const heap = path.join(w.vibestHome, "heap")
        expect(
          path.dirname(written) === heap && /^vibestd-.+\.heapsnapshot$/.test(path.basename(written)),
          `default snapshot path: ${written}`,
        )
        expect((await mode(heap)) === 0o700, `heap folder has mode ${(await mode(heap)).toString(8)}`)
        await snapshotAt(written)
      }

      {
        const heap = path.join(w.vibestHome, "heap")
        await fs.chmod(heap, 0o755)
        await snapshotAt(await heapDump())
        expect((await mode(heap)) === 0o700, `a widened heap folder stays at ${(await mode(heap)).toString(8)}`)
        await fs.rm(heap, { recursive: true })
        const elsewhere = path.join(w.root, "heap-elsewhere")
        await fs.mkdir(elsewhere)
        await fs.symlink(elsewhere, heap)
        const linked = await w.vibest(["api", "debug.heapDump"])
        expect(
          linked.code !== 0 &&
            linked.stderr.includes("HeapSnapshotUnwritable") &&
            linked.stderr.includes("symbolic link"),
          `debug.heapDump into a symlinked heap folder: ${linked.code} ${linked.stdout}${linked.stderr}`,
        )
        expect((await fs.readdir(elsewhere)).length === 0, "a snapshot was written through the symlink")
        await fs.rm(heap)

        const missing = await w.vibest([
          "api",
          "debug.heapDump",
          "--path",
          path.join(w.root, "no-such-folder", "x.heapsnapshot"),
        ])

        expect(
          missing.code !== 0 &&
            missing.stderr.includes("HeapSnapshotUnwritable") &&
            missing.stderr.includes("no-such-folder"),
          `debug.heapDump into a missing folder: ${missing.code} ${missing.stdout}${missing.stderr}`,
        )
      }

      {
        const wanted = path.join(w.repository, "here.heapsnapshot")
        const written = await heapDump(wanted)
        await snapshotAt(wanted)
        expect(
          (await fs.realpath(written)) === (await fs.realpath(wanted)),
          `snapshot written to ${written}, not ${wanted}`,
        )
        const before = await fs.readFile(wanted)
        const again = await w.vibest(["api", "debug.heapDump", "--path", wanted])
        expect(
          again.code !== 0 && again.stderr.includes("HeapSnapshotExists") && again.stderr.includes("already exists"),
          `second debug.heapDump to the same file: ${again.code} ${again.stdout}${again.stderr}`,
        )
        expect((await fs.readFile(wanted)).equals(before), "the existing snapshot was overwritten")
        await fs.rm(wanted)
      }
    },
  },
]

export default checks
