import { expect, herdr, runtimeOf, type World } from "../world.ts"
import { isolatedCore } from "./hc.ts"

const hcKey = (c: string) =>
  c === " " ? "space" : c === ":" ? "shift+;" : /[A-Z]/.test(c) ? `shift+${c.toLowerCase()}` : c

export const terminalControls = (
  w: World,
  core: Awaited<ReturnType<typeof isolatedCore>> | undefined,
  herdrSocket: string,
) => {
  const terminalOf = (id: string) => {
    const at = runtimeOf(w, id).id ?? ""

    return core ? (at.split("@")[0] ?? "") : (at.split("/")[1] ?? "")
  }

  const screen = async (id: string) => {
    if (core) return (await core.hc("read", terminalOf(id))).stdout

    const read = await herdr(herdrSocket, "pane.read", {
      pane_id: terminalOf(id),
      source: "visible",
      strip_ansi: true,
    }).catch((e: Error) => ({ read: { text: `(no screen: ${e.message})` } }))

    return String((read.read as { text?: string } | undefined)?.text ?? "")
  }

  const typeText = async (id: string, text: string) => {
    if (core) {
      const r = await core.hc("keys", terminalOf(id), ...[...text].map(hcKey))
      expect(r.code === 0, `hc keys: ${r.stderr}${r.stdout}`)
    } else await herdr(herdrSocket, "pane.send_text", { pane_id: terminalOf(id), text })
  }

  const pressKeys = async (id: string, keys: ReadonlyArray<string>) => {
    if (core) {
      const r = await core.hc("keys", terminalOf(id), ...keys)
      expect(r.code === 0, `hc keys: ${r.stderr}${r.stdout}`)
    } else await herdr(herdrSocket, "pane.send_keys", { pane_id: terminalOf(id), keys })
  }

  return { terminalOf, screen, typeText, pressKeys }
}
