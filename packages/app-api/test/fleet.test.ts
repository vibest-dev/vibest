import type { EventStream } from "@vibest/schema/event-stream"
import { emptyState } from "@vibest/state/watch-state"
import { describe, expect, it } from "vitest"

import { DEMO, DEMO_COMPUTERS, DEMO_MACHINE, DEMO_SERVER, makeDemo } from "../src/demo.ts"
import { Fleet, hostOf, mergedState, type SeenComputer, wayOf } from "../src/fleet.ts"
import { CONNECTING } from "../src/live.ts"

const until = async (ready: () => boolean) => {
  while (!ready()) await new Promise((resolve) => setTimeout(resolve, 5))
}

const open = async () => {
  const demo = makeDemo()
  const fleet = new Fleet(demo.links, demo.lastSeen, 60_000)

  fleet.start()
  await until(() => fleet.getSnapshot().environments.filter((each) => each.status === "connected").length === 2)
  await until(() => fleet.getSnapshot().projects.length === 6)

  return fleet
}

describe("fleet", () => {
  it("shows every computer in one state; a computer that sleeps keeps what was last seen", async () => {
    const fleet = await open()
    const { environments, projects, sessions, note } = fleet.getSnapshot()

    expect(environments.map(({ name, status }) => [name, status])).toEqual([
      ["Mac mini", "connected"],
      ["Build server", "connected"],
      ["MacBook Pro", "unreachable"],
    ])
    expect(note).toBe("")
    expect(new Set(projects.map((each) => each.environmentId)).size).toBe(3)
    expect(sessions.some(({ session }) => session.sessionId === DEMO.notesSync)).toBe(true)

    await fleet.stop()
  })

  it("sends each call to the computer it names", async () => {
    const fleet = await open()
    const heard: EventStream.Item[] = []

    fleet.events.on((item) => heard.push(item))

    const [ask] = await fleet.api.attention(DEMO_SERVER)

    expect(ask?.attentionId).toBe(DEMO.backupAsk)
    expect(await fleet.api.attention(DEMO_MACHINE)).toHaveLength(1)
    await fleet.api.sendToSession({
      sessionId: DEMO.bench,
      environmentId: DEMO_SERVER,
      text: "Stop after ten",
      delivery: "queue",
    })
    await until(() => heard.some((item) => item.type === "session.status"))
    expect(new Set(heard.map((item) => item.environmentId))).toEqual(new Set([DEMO_SERVER]))

    await fleet.stop()
  })

  it("reaches a computer through another one while its own line is down", () => {
    const [mini, server] = DEMO_COMPUTERS

    const seen = (computer: typeof mini, note: string, peers: readonly string[] = []): SeenComputer => ({
      computer: computer!,
      problem: null,
      state: {
        ...emptyState(note),
        localEnvironmentId: computer!.id,
        environments: peers.map((environmentId) => ({
          environmentId,
          name: "server",
          target: { type: "iroh" as const },
          status: "connected" as const,
        })),
      },
    })

    const throughMini = [seen(mini, "", [DEMO_SERVER]), seen(server, CONNECTING)]

    expect(hostOf(throughMini, DEMO_SERVER)?.computer.id).toBe(DEMO_MACHINE)
    expect(hostOf([seen(mini, "", [DEMO_SERVER]), seen(server, "")], DEMO_SERVER)?.computer.id).toBe(DEMO_SERVER)

    const signedOut = { ...seen(mini, "Signed out"), problem: { type: "signed_out" as const, message: "Signed out" } }

    expect(mergedState([signedOut]).environments[0]?.status).toBe("needs_login")

    const ended = { ...seen(server, "Signed out"), problem: signedOut.problem }

    expect(wayOf(throughMini, DEMO_SERVER)).toBe("through")
    expect(wayOf([seen(mini, "", [DEMO_SERVER]), ended], DEMO_SERVER)).toBe("signed_out")
    expect(wayOf([seen(mini, "", [DEMO_SERVER]), seen(server, "")], DEMO_SERVER)).toBe("direct")
    expect(wayOf([ended], DEMO_SERVER)).toBe("direct")
  })
})
