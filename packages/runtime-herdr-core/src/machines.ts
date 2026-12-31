import type { api, HcFailure, HcClient } from "@vibest/herdr-core-sdk"
import type * as VibestPlugin from "@vibest/plugin/builtin"
import { Duration, Effect, Exit, Option, Predicate, type Scope, Semaphore, Stream } from "effect"

import { type HcTerminal, KIND, LABEL } from "./terminal-runtime.ts"

type Hc = Pick<HcClient, "call">

type Event = VibestPlugin.Environment.Info & { readonly target: { readonly type: "ssh" } }

const overSsh = (event: VibestPlugin.Environment.Info): event is Event => event.target.type === "ssh"

type Held = ReadonlyMap<VibestPlugin.Environment.Id, Event>

type Terminal = HcTerminal

const offline = (e: HcFailure) =>
  Predicate.isTagged(e, "HcTransportError") ? `hc here is offline (${e.message})` : `hc here: ${e.message}`

const failed = (e: HcFailure) => `${offline(e)}${Predicate.isTagged(e, "HcError") && e.hint ? ` (${e.hint})` : ""}`

const stateNote = (name: string, row: api.MachineView): VibestPlugin.EnvironmentNote => ({
  message: `hc here reaches ${name} as ${row.name}: ${row.state}${row.why ? ` (${row.why})` : ""}`,
  ...(row.state === "needs_login" && { fix: `hc machine login ${row.name}` }),
})

const addCommand = (event: Event, session: string) =>
  `hc machine add --name ${event.name}${session === "" ? "" : ` --session ${session}`} ${event.target.destination}`

const SETTLE = { tries: 50, every: Duration.millis(200) }

const settled = (hc: Hc, core: string) =>
  Effect.gen(function* () {
    for (let i = 0; i < SETTLE.tries; i++) {
      const row = (yield* hc.call("machine.list", {})).machines.find((r) => r.id === core)

      if (row === undefined || row.state !== "connecting") return
      yield* Effect.sleep(SETTLE.every)
    }
  })

const hcThere = (event: VibestPlugin.Environment.Info) => event.runtimes?.find((r) => r.runtime === KIND)

const inUse = (row: api.MachineView, held: Held) => {
  for (const peer of held.values()) {
    const runtime = hcThere(peer)

    if (runtime === undefined && peer.runtimes?.length) continue
    const core = runtime?.link?.core

    if (core === undefined ? peer.target.destination === row.target : core === row.id) return true
  }

  return false
}

const inventory = (hc: Hc, held: Held) => {
  const lock = Semaphore.makeUnsafe(1)
  let revision = 0

  const changed = Effect.sync(() => {
    revision++
  })

  const update = <A>(apply: (rows: ReadonlyArray<api.MachineView>) => Effect.Effect<A, HcFailure>) =>
    Effect.gen(function* () {
      while (true) {
        const seen = revision
        const { machines } = yield* hc.call("machine.list", {})

        const result = yield* lock.withPermit(
          Effect.suspend(() => (seen === revision ? Effect.asSome(apply(machines)) : Effect.succeedNone)),
        )

        if (Option.isSome(result)) return result.value
      }
    })

  return {
    held,
    update,
    settle: (core: string) => settled(hc, core),
    connect: (machine: string) => hc.call("machine.connect", { machine }),
    add: (event: Event, session: string) =>
      hc
        .call("machine.add", { target: event.target.destination, name: event.name, session })
        .pipe(Effect.ensuring(changed)),
    remove: (machine: string) => hc.call("machine.rm", { machine }).pipe(Effect.ensuring(changed)),
  }
}

type Inventory = ReturnType<typeof inventory>

const ensure = (machines: Inventory, startFix: Effect.Effect<string>, event: Event) => {
  const { held } = machines
  const current = () => held.get(event.environmentId) === event
  const notes: Array<VibestPlugin.EnvironmentNote> = []

  return Effect.gen(function* () {
    const there = hcThere(event)

    if (there === undefined || !current()) return
    const core = there.link?.core

    if (core === undefined) {
      if (there.status !== "online")
        notes.push({
          message: `${event.name}'s hc is ${there.status}${there.reason ? `: ${there.reason}` : ""}`,
        })

      return
    }

    const session = there.link?.session ?? ""
    const add = machines.add(event, session)

    const outcome = yield* machines.update(
      Effect.fnUntraced(function* (rows) {
        if (!current()) return
        const mine = rows.find((row) => row.id === core)

        if (mine !== undefined) return mine.state === "connected" ? undefined : { reconnect: mine }

        if (session === "") {
          notes.push({
            message: `hc: ${event.name}'s hc runs on a socket of no session, so it is not added here; add it by hand`,
            fix: `hc machine add --name ${event.name} --session <its session> ${event.target.destination}`,
          })

          return
        }

        return yield* add.pipe(
          Effect.as("added" as const),
          Effect.catchTag("HcError", (e) => Effect.succeed(e)),
        )
      }),
    )

    if (outcome === undefined) return

    if (outcome === "added") {
      notes.push({ message: `hc: added ${event.name} to herdr-core here; herdr-app shows its terminals` })

      return yield* machines.settle(core)
    }

    if ("reconnect" in outcome) {
      const after = yield* machines
        .connect(outcome.reconnect.name)
        .pipe(Effect.catchTag("HcError", () => Effect.succeed(outcome.reconnect)))

      if (after.state !== "connected") notes.push({ ...stateNote(event.name, after), kept: false })

      return
    }

    if (outcome.kind === "already_added") return

    if (outcome.kind !== "name_taken") {
      notes.push({ message: failed(outcome), fix: addCommand(event, session) })

      return
    }

    const replaced = yield* machines.update(
      Effect.fnUntraced(function* (rows) {
        if (!current() || rows.some((row) => row.id === core)) return
        const holder = rows.find((row) => row.name === event.name)

        if (holder === undefined) {
          notes.push({ message: failed(outcome), fix: addCommand(event, session) })

          return
        }

        if (inUse(holder, held)) {
          notes.push({ message: `hc here has a machine ${event.name} still used by another environment` })

          return
        }

        if (
          holder.target !== event.target.destination ||
          (holder.session ?? "") !== session ||
          holder.state === "connected"
        ) {
          notes.push({
            message: `hc here has a machine ${event.name} that is another one`,
            fix: `hc machine rm ${event.name} (or rename it), then ${addCommand(event, session)}`,
          })

          return
        }

        yield* machines.remove(holder.name)

        if (!current() || inUse(holder, held)) return
        yield* add

        return holder.id
      }),
    )

    if (replaced === undefined) return
    yield* machines.settle(core)
    notes.push({
      message: `hc: ${event.name}'s core changed (${replaced.slice(0, 8)} → ${core.slice(0, 8)}); replaced`,
    })
  }).pipe(
    Effect.catch((e) =>
      Predicate.isTagged(e, "HcTransportError")
        ? Effect.map(startFix, (fix) => notes.push({ message: failed(e), fix, kept: false }))
        : Effect.sync(() =>
            notes.push({ message: failed(e), fix: addCommand(event, hcThere(event)?.link?.session ?? "") }),
          ),
    ),
    Effect.as(notes),
  )
}

const discard = (machines: Inventory, event: Event) => {
  const { held } = machines
  const notes: Array<VibestPlugin.EnvironmentNote> = []

  return Effect.gen(function* () {
    const there = hcThere(event)
    const core = there?.link?.core

    if (core === undefined && (event.runtimes?.length ?? 0) > 0 && there === undefined) return
    yield* machines.update(
      Effect.fnUntraced(function* (rows) {
        const doomed = rows.filter((row) =>
          core === undefined ? row.target === event.target.destination : row.id === core,
        )

        if (core === undefined && doomed.length > 1) {
          const message = `hc here has ${doomed.length} machines for ${event.target.destination}`
          notes.push(
            doomed.some((row) => inUse(row, held))
              ? { message: `${message}; another environment still uses this target` }
              : { message: `${message}; remove the right one`, fix: "hc machine rm <name>" },
          )

          return
        }

        for (const row of doomed) {
          if (inUse(row, held)) continue
          yield* machines.remove(row.name).pipe(
            Effect.catchTag("HcError", (e) =>
              e.kind === "machine_unknown"
                ? Effect.void
                : Effect.sync(() =>
                    notes.push({
                      message: failed(e),
                      ...(!inUse(row, held) && { fix: `hc machine rm ${row.name}` }),
                    }),
                  ),
            ),
          )
        }
      }),
    )
  }).pipe(
    Effect.catch((e) =>
      Effect.sync(() =>
        notes.push({
          message: `${failed(e)}; it may still have ${event.name}`,
          ...(!held.size && { fix: `hc machine rm ${event.name}` }),
        }),
      ),
    ),
    Effect.as(notes),
  )
}

const lifecycle = (hc: Hc, startFix: Effect.Effect<string>) => {
  const held = new Map<VibestPlugin.Environment.Id, Event>()
  const machines = inventory(hc, held)

  return {
    connect: (event: Event) =>
      Effect.suspend(() => {
        held.set(event.environmentId, event)

        return ensure(machines, startFix, event)
      }),
    remove: (event: Event) =>
      Effect.suspend(() => {
        held.delete(event.environmentId)

        return discard(machines, event)
      }),
    reset: () => Effect.forEach([...held.values()], (event) => ensure(machines, startFix, event), { discard: true }),
  }
}

const NONE: ReadonlyMap<string, Terminal> = new Map()

const sshOnly = (name: string) =>
  `vibest adds a machine to hc over SSH only, so ${name}'s hc agents are not shown here; vibest read <id> reads them`

const unadded = (hc: Hc, event: VibestPlugin.Environment.Info) =>
  Effect.gen(function* () {
    const core = hcThere(event)?.link?.core

    if (core === undefined) return []
    const { machines } = yield* hc.call("machine.list", {})

    return machines.some((row) => row.id === core) ? [] : [{ message: sshOnly(event.name) }]
  }).pipe(Effect.orElseSucceed(() => []))

type Listed = Pick<api.ListResult, "machines" | "terminals">

const locate = (
  list: Effect.Effect<Listed, HcFailure>,
  remote: VibestPlugin.Runtime.Remote,
  sessions: ReadonlyMap<string, HcTerminal>,
  startFix: Effect.Effect<string>,
): Effect.Effect<VibestPlugin.Runtime.Located<HcTerminal>> =>
  Effect.gen(function* () {
    const core = remote.link.core

    if (core === undefined)
      return { missing: false, terminals: NONE, note: `${remote.environmentName} gave no hc link` }
    const listed = yield* list
    const row = listed.machines.find((r) => r.id === core)

    if (row === undefined)
      return remote.target === undefined
        ? { missing: false, terminals: NONE, note: sshOnly(remote.environmentName) }
        : { missing: true, terminals: NONE }

    if (row.state !== "connected") {
      const note = stateNote(remote.environmentName, row)

      return {
        missing: false,
        terminals: NONE,
        as: row.name,
        note: `${note.message}${note.fix ? `; fix: ${note.fix}` : ""}`,
      }
    }

    if (sessions.size === 0) return { missing: false, terminals: NONE, as: row.name }
    const wanted = new Set(sessions.keys())
    const terminals = new Map<string, HcTerminal>()

    for (const t of listed.terminals) {
      const session = t.labels[LABEL.session]

      if (t.address.startsWith(`${row.name}/`) && session !== undefined && wanted.has(session))
        terminals.set(session, { address: t.address })
    }

    return {
      missing: false,
      terminals,
      as: row.name,
      ...(terminals.size < wanted.size && {
        note: `hc here has no terminal of that session under ${row.name}/ (it may have exited there)`,
      }),
    }
  }).pipe(
    Effect.catch((e) =>
      Effect.map(Predicate.isTagged(e, "HcTransportError") ? startFix : Effect.succeed(""), (fix) => ({
        missing: false,
        terminals: NONE,
        note: `${failed(e)}${fix === "" ? "" : `; fix: ${fix}`}`,
      })),
    ),
  )

const KEPT = Duration.seconds(1)

export const locator = (hc: Hc, startFix: Effect.Effect<string>) =>
  Effect.gen(function* () {
    let followed = false
    let changes = 0

    const machines = Effect.map(hc.call("machine.list", {}), (found): Listed => ({ ...found, terminals: [] }))

    const [held, forget] = yield* Effect.cachedInvalidateWithTTL(
      hc.call("terminal.list", { labels: { [LABEL.runtime]: KIND } }),
      (exit) => (followed && Exit.isSuccess(exit) ? KEPT : Duration.zero),
    )

    const list = Effect.suspend(() => {
      const seen = changes

      return Effect.flatMap(held, (found) => (seen === changes ? Effect.succeed(found) : held))
    })

    return {
      mirrorsChanged: (following: boolean) =>
        Effect.suspend(() => {
          followed = following
          changes++

          return forget
        }),
      locate: (remote: VibestPlugin.Runtime.Remote, sessions: ReadonlyMap<string, HcTerminal>) =>
        locate(sessions.size === 0 ? machines : list, remote, sessions, startFix),
    }
  })

export const mirrorEvents = (
  hc: Pick<HcClient, "subscribe">,
  online: Stream.Stream<unknown>,
): Stream.Stream<{ readonly type: "mirrors" }> =>
  online.pipe(
    Stream.switchMap(() =>
      hc.subscribe({ docs: ["vibest"] }).pipe(
        Stream.filter(
          (notice) =>
            Predicate.isTagged(notice, "Subscribed") ||
            (Predicate.isTagged(notice, "Notification") && notice.method === "missed"),
        ),
        Stream.map(() => ({ type: "mirrors" as const })),
        Stream.catch(() => Stream.empty),
      ),
    ),
  )

export const mirror = (
  environment: VibestPlugin.EnvironmentDomain,
  hc: Hc,
  startFix: Effect.Effect<string>,
  resets: Stream.Stream<unknown>,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const machines = lifecycle(hc, startFix)
    yield* environment.hook(
      "connect.after",
      (event) => (overSsh(event) ? machines.connect(event) : unadded(hc, event)),
      { runtime: KIND },
    )
    yield* environment.hook("remove.after", (event) => (overSsh(event) ? machines.remove(event) : Effect.succeed([])), {
      runtime: KIND,
    })
    yield* resets.pipe(Stream.runForEach(machines.reset), Effect.forkScoped)
  })
