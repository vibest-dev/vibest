import type { ContextEvent, Registration, SystemPart } from "./opencode.ts"

interface Host {
  readonly options: { readonly system?: string }
  readonly session: {
    readonly hook: (name: "context", callback: (event: ContextEvent) => void) => Promise<Registration>
  }
}

export const appendSystem = async (ctx: Host) => {
  const text = ctx.options.system

  if (!text) return undefined
  const part: SystemPart = Object.freeze({ type: "text", text })

  return ctx.session.hook("context", (event) => {
    event.system.push(part)
  })
}
