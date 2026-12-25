import { PROTOCOL } from "@vibest/schema/version"
import { describe, expect, it } from "vitest"

import { type Computer, inviteOf, signIn, signOut } from "../src/pairing.ts"

const LINK = "https://mini.tail1.ts.net/auth/enter?code=c0de"

const answer =
  (status: number): typeof globalThis.fetch =>
  async () =>
    Response.json({}, { status })

const fails =
  (message: string): typeof globalThis.fetch =>
  async () => {
    throw new TypeError("fetch failed", { cause: new Error(message) })
  }

const problem = (fetch: typeof globalThis.fetch, link = LINK) =>
  signIn(link, "Phone", fetch).then(
    () => "signed in",
    (error: { readonly problem: { readonly type: string } }) => error.problem.type,
  )

describe("pairing", () => {
  it("reads the link of a code, by itself and inside the app's own link", () => {
    const invite = { url: "https://mini.tail1.ts.net", host: "mini.tail1.ts.net", code: "c0de" }

    expect(inviteOf(` ${LINK} `)).toEqual(invite)
    expect(inviteOf(`vibest://connect?link=${encodeURIComponent(LINK)}`)).toEqual(invite)
    expect(inviteOf("https://mini.tail1.ts.net:8443/auth/enter?code=c0de")?.url).toBe("https://mini.tail1.ts.net:8443")
  })

  it("takes the bearer of a vibestd on 127.0.0.1 for a trial in a simulator, without asking it for a sign-in", async () => {
    expect(await signIn("http://127.0.0.1:4100/auth/enter?token=env.t0ken", "Phone", fails("not asked"))).toEqual({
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
      "https://mini.tail1.ts.net/auth/enter",
      "https://mini.tail1.ts.net/?code=c0de",
      "http://mini.tail1.ts.net/auth/enter?code=c0de",
      "http://192.168.1.5:4100/auth/enter?token=env.t0ken",
      "http://127.0.0.1:4100/auth/enter?ticket=t1&next=%2F",
      "https://evil.example/auth/enter?code=c0de",
      "https://ts.net.evil.example/auth/enter?code=c0de",
    ])
      expect(inviteOf(text)).toBeNull()
  })

  it("trades the code for the token of this phone", async () => {
    const seen: Array<{ url: string; init: RequestInit | undefined }> = []

    const computer = await signIn(LINK, "Phone", async (input, init) => {
      seen.push({ url: String(input), init })

      return Response.json({
        deviceId: "dev_000000000001TestTestTestTe",
        token: "t0ken",
        environmentId: "00000000-0000-4000-8000-000000000001",
        name: "mini",
      })
    })

    expect(computer).toEqual({
      id: "00000000-0000-4000-8000-000000000001",
      name: "mini",
      url: "https://mini.tail1.ts.net",
      token: "t0ken",
      deviceId: "dev_000000000001TestTestTestTe",
    })
    expect(seen[0]?.url).toBe("https://mini.tail1.ts.net/api/experimental/device/sign-in")
    expect(seen[0]?.init?.body).toBe(JSON.stringify({ code: "c0de", name: "Phone" }))
    expect(new Headers(seen[0]?.init?.headers).get("vibest-protocol")).toBe(String(PROTOCOL))
  })

  it("signs this phone out on the computer, and says when it is still listed there", async () => {
    const computer: Computer = {
      id: "env",
      name: "mini",
      url: "https://mini.tail1.ts.net",
      token: "t0ken",
      deviceId: "dev_1",
    }

    const seen: Array<{ url: string; init: RequestInit | undefined }> = []

    const there = await signOut(computer, async (input, init) => {
      seen.push({ url: String(input), init })

      return new Response(null, { status: 204 })
    })

    expect(there).toBe(true)
    expect(seen[0]?.url).toBe("https://mini.tail1.ts.net/api/experimental/device/dev_1")
    expect(seen[0]?.init?.method).toBe("DELETE")
    expect(new Headers(seen[0]?.init?.headers).get("authorization")).toBe("Bearer t0ken")
    expect(await signOut(computer, answer(401))).toBe(true)
    expect(await signOut(computer, answer(404))).toBe(true)
    expect(await signOut(computer, answer(502))).toBe(false)
    expect(await signOut(computer, fails("The request timed out."))).toBe(false)
  })

  it("says what is wrong", async () => {
    expect(await problem(answer(410))).toBe("code")
    expect(await problem(answer(409))).toBe("version")
    expect(await problem(answer(502))).toBe("stopped")
    expect(await problem(fails("A server with the specified hostname could not be found."))).toBe("no_tailscale")
    expect(await problem(fails('Unable to resolve host "mini.tail1.ts.net": No address associated'))).toBe(
      "no_tailscale",
    )
    expect(await problem(fails("The request timed out."))).toBe("asleep")
    expect(await problem(fails("The Internet connection appears to be offline."))).toBe("offline")
    expect(await problem(fails("Could not connect to the server."))).toBe("stopped")
    expect(await problem(fails("Failed to connect to mini.tail1.ts.net/100.64.0.7:443"))).toBe("stopped")
    expect(
      await problem(
        fails("failed to connect to mini.tail1.ts.net/100.64.0.7 (port 443) from /100.64.0.8 after 10000ms"),
      ),
    ).toBe("asleep")
    await expect(signIn(LINK, "Phone", fails("Could not connect to the server."))).rejects.toThrow(
      "This code is too old, or Vibest is not running on mini. Make a new code there.",
    )
    expect(await problem(answer(200), "https://evil.example/auth/enter?code=c0de")).toBe("other")
  })
})
