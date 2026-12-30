import { PIPE_MAGIC } from "@vibest/client/pipe-frame"
import { DeviceLink } from "@vibest/schema/device-link"
import { describe, expect, it } from "vitest"

import { problemOf } from "../src/connection-problem.ts"
import { dialed, type Line } from "../src/line.ts"
import { type Computer, inviteOf, type Phone, signIn, type SignInFailed, signOut } from "../src/pairing.ts"

const PEER = { publicKey: "ab".repeat(32), relays: ["https://relay.example/", "https://own.example/"] } as const

const CODE = "0123456789abcdef0123456789abcdef"

const LINK = DeviceLink.encode({ ...PEER, secret: CODE })

const COMPUTER: Computer = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "mini",
  url: "http://vibest",
  token: "",
  deviceId: "00000000-0000-4000-8000-000000000009",
  peer: PEER,
}

const offline: Phone = { dial: () => dialed(() => Promise.reject(new Error("timed out"))) }

const answering = (text: string, closed = "closed by peer (code 0)") => {
  const asked: { protocol: string; peer: DeviceLink.Peer; text: string }[] = []

  const phone: Phone = {
    dial: (peer, protocol) =>
      dialed(async (): Promise<Line> => {
        const written = Promise.withResolvers<void>()

        return {
          write: async (bytes) => {
            asked.push({ protocol, peer, text: new TextDecoder().decode(bytes) })
            written.resolve()
          },
          read: async () => {
            await written.promise

            return new TextEncoder().encode(text)
          },
          closed: async () => {
            await written.promise

            return closed
          },
          close: () => undefined,
        }
      }),
  }

  return { asked, phone }
}

const problem = (phone: Phone, link = LINK) =>
  signIn(link, "Phone", phone).then(
    () => null,
    (error: SignInFailed) => error.problem,
  )

describe("pairing", () => {
  it("reads the link of a code, also as the app gets it from the system", () => {
    expect(inviteOf(` ${LINK} `)).toEqual({ ...PEER, secret: CODE })
    expect(inviteOf(`${PEER.publicKey}.${CODE}.${PEER.relays.join(",")}`)).toEqual({ ...PEER, secret: CODE })
  })

  it("takes the bearer of a vibestd on 127.0.0.1 for a trial in a simulator, without asking it for a sign-in", async () => {
    expect(await signIn("http://127.0.0.1:4100/auth/enter?token=env.t0ken", "Phone", offline)).toEqual({
      id: "env",
      name: "127.0.0.1:4100",
      url: "http://127.0.0.1:4100",
      token: "t0ken",
      deviceId: "",
    })
  })

  it("takes no other address and no other text", () => {
    for (const text of [
      "",
      "hello",
      "vibest://connect",
      "vibest://connect?link=c0de",
      "vibest://connect?link=%",
      `${PEER.publicKey}.${CODE}.`,
      `${PEER.publicKey}.${CODE}.relay.example`,
      "http://192.168.1.5:4100/auth/enter?token=env.t0ken",
      "http://127.0.0.1:4100/auth/enter?ticket=t1&next=%2F",
      "https://evil.example/auth/enter?code=c0de",
    ])
      expect(inviteOf(text)).toBeNull()
  })

  it("trades the code for a place on the computer's list", async () => {
    const { id, deviceId, name } = COMPUTER
    const { asked, phone } = answering(`${JSON.stringify({ environmentId: id, deviceId, name })}\n`)

    expect(await signIn(LINK, "Phone", phone)).toEqual(COMPUTER)
    expect(asked).toEqual([
      { protocol: "vibest/redeem/1", peer: PEER, text: `${JSON.stringify({ secret: CODE, name: "Phone" })}\n` },
    ])
  })

  it("signs this phone out on the computer, and says when it is still listed there", async () => {
    expect(await signOut(COMPUTER, answering("", "closed by peer: signed out (code 403)").phone)).toBe(true)
    expect(await signOut(COMPUTER, offline)).toBe(false)
    expect(await signOut({ ...COMPUTER, signedOut: true }, offline)).toBe(true)
  })

  it("asks a second time when the line is lost before the answer, and a refusal means signed out", async () => {
    const removed = Promise.withResolvers<void>()
    let dials = 0

    const lost = async (): Promise<never> => {
      await removed.promise
      throw new Error("connection lost")
    }

    const phone: Phone = {
      dial: () =>
        dialed(async (): Promise<Line> => {
          dials += 1
          const first = dials === 1
          let reads = 0

          return {
            read: async () => {
              reads += 1

              return first && reads === 1 ? PIPE_MAGIC : lost()
            },
            write: async (bytes) => {
              if (new TextDecoder().decode(bytes).includes(`/api/device/${COMPUTER.deviceId}`)) removed.resolve()
            },
            closed: async () => {
              await removed.promise

              return first ? "connection lost" : "closed by peer: not a guest (code 403)"
            },
            close: () => undefined,
          }
        }),
    }

    expect(await signOut(COMPUTER, phone)).toBe(true)
    expect(dials).toBe(2)
  })

  it("says what is wrong", async () => {
    expect(await problem(offline, "hello")).toEqual({
      type: "other",
      message: "This is not a code of Vibest.",
    })
    expect(await problem(answering("", "closed by peer: the code is not valid (code 403)").phone)).toEqual({
      type: "code",
      message: "This code was used or is too old. Make a new one on your computer.",
    })
    expect((await problem(offline))?.type).toBe("asleep")
    const place = { name: "mini" }

    expect(problemOf({ status: 401 }, place)).toEqual({
      type: "signed_out",
      message: "This phone is signed out of mini. Scan a new code there.",
    })
    expect(problemOf({ status: 409 }, place).type).toBe("version")
    expect(problemOf({ status: 502 }, place).type).toBe("stopped")
    expect(problemOf(new Error("The Internet connection appears to be offline."), place).type).toBe("offline")
  })
})
