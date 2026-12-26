import { assert, describe, it } from "@effect/vitest"
import { TailnetDoor } from "@vibest/server/tailnet-door"
import { HttpServerResponse } from "effect/http"

const TAILNET = "mini.tail1.ts.net"
const SIGN_IN = "/api/experimental/device/sign-in"

const admit = (
  path: string,
  facts: { method?: string; device?: boolean; tailnet?: string | undefined; headers?: Record<string, string> } = {},
) => {
  const headers = new Map(Object.entries({ host: TAILNET, ...facts.headers }))

  return TailnetDoor.admission({
    method: facts.method ?? "GET",
    path,
    tailnet: "tailnet" in facts ? facts.tailnet : TAILNET,
    read: (name) => headers.get(name),
    device: facts.device ?? false,
  })
}

describe("who gets in through Tailscale", () => {
  it("a phone with its token, the sign-in with a code, and the page that leads to the app", () => {
    assert.strictEqual(admit("/api/session", { device: true }).type, "device")
    assert.strictEqual(admit(SIGN_IN, { method: "POST" }).type, "sign_in")
    assert.strictEqual(admit("/auth/enter").type, "link")
    assert.strictEqual(admit("/auth/enter", { headers: { host: `${TAILNET}:443` } }).type, "link")
  })

  it("no page and no call without a token", () => {
    for (const path of ["/", "/p/prj_1", "/assets/a.js", "/api/session", "/openapi.json", SIGN_IN])
      assert.deepInclude(admit(path), { status: 401 })
    assert.deepInclude(admit("/api/experimental/device", { method: "POST" }), { status: 401 })
  })

  it("nothing from a web page, from the internet or at another address", () => {
    for (const [name, value] of [
      ["origin", `https://${TAILNET}`],
      ["tailscale-funnel-request", "?1"],
      ["host", `${TAILNET}:8443`],
      ["host", "other.tail1.ts.net"],
      ["host", "127.0.0.1:4100"],
    ] as const)
      for (const path of ["/api/session", "/auth/enter"])
        assert.deepInclude(admit(path, { device: true, headers: { [name]: value } }), { status: 403 })
    assert.deepInclude(admit("/api/session", { device: true, tailnet: undefined }), { status: 403 })
  })

  it("a call that a proxy passed on is not from this computer, whatever Host it names", () => {
    const read = (headers: Record<string, string>) => (name: string) => headers[name]
    assert.isTrue(TailnetDoor.onLoopback(read({ host: "127.0.0.1:4100" })))
    assert.isTrue(TailnetDoor.onLoopback(read({ host: "localhost:5000" })))
    assert.isFalse(TailnetDoor.onLoopback(read({ host: TAILNET })))
    assert.isFalse(TailnetDoor.onLoopback(read({ host: "127.0.0.1:4100", "x-forwarded-for": "100.64.0.7" })))
  })
})

it("the page holds one button that opens the app with the link, and nothing of the code that could be markup", async () => {
  const body = async (code: string) =>
    (await HttpServerResponse.toWeb(TailnetDoor.linkPage(TAILNET, code)).text()).match(/<a href="([^"]*)">/)?.[1]

  const link = `https://${TAILNET}/auth/enter?code=c0de`
  assert.strictEqual(await body("c0de"), `vibest://connect?link=${encodeURIComponent(link)}`)
  assert.notMatch((await body('"><script>')) ?? "", /[<>"]/)

  const { headers } = HttpServerResponse.toWeb(TailnetDoor.linkPage(TAILNET, "c0de"))
  assert.strictEqual(headers.get("cache-control"), "no-store")
  assert.isNull(headers.get("set-cookie"))
  assert.include(headers.get("content-security-policy") ?? "", "default-src 'self'")
})
