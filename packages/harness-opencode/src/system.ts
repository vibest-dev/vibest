import { Result } from "effect"
import { Base64 } from "effect/encoding"

import type { ContextEvent, Registration, SystemPart } from "./opencode.ts"

interface Host {
  readonly options: { readonly systemBase64?: string }
  readonly session: {
    readonly hook: (name: "context", callback: (event: ContextEvent) => void) => Promise<Registration>
  }
}

export const appendSystem = async (ctx: Host) => {
  const decoded = Base64.decodeString(ctx.options.systemBase64 ?? "")
  const text = Result.isSuccess(decoded) ? decoded.success : ""

  if (!text) return undefined
  const part: SystemPart = Object.freeze({ type: "text", text })

  return ctx.session.hook("context", (event) => {
    event.system.push(part)
  })
}
