import type { Editor, Location, TuiContext } from "./opencode.ts"

const POLL_MS = 200

const GIVE_UP_MS = 60_000

const flag = (argv: ReadonlyArray<string>, name: string) => {
  const at = argv.lastIndexOf(name)

  return at < 0 ? undefined : argv[at + 1]
}

const isComposer = (editor: Editor | null | undefined): editor is Editor =>
  editor?.traits?.owner === "opencode" && editor.traits.role === "prompt" && !editor.traits.status

const sameLocation = (a: Location | undefined, b: Location | undefined) =>
  a !== undefined && b !== undefined && a.directory === b.directory && a.workspaceID === b.workspaceID

const submitLaunchPrompt = (ctx: TuiContext, session: string, text: string) => {
  const input = ctx.renderer.keyInput
  let synced: Location | undefined
  let syncing = false
  let seen = false

  const onSession = () => {
    const route = ctx.ui.router.current()

    return route.type === "session" && route.sessionID === session
  }

  const modelsReady = (location: Location) => {
    if (sameLocation(synced, location))
      return (
        (ctx.data.location.agent.list(location)?.length ?? 0) > 0 &&
        (ctx.data.location.model.list(location)?.length ?? 0) > 0 &&
        ctx.data.location.config.list(location) !== undefined &&
        ctx.ui.model.current() !== undefined
      )

    if (!syncing) {
      syncing = true
      void ctx.data.location.sync(location).then(
        () => {
          synced = location
          syncing = false
        },
        () => {
          syncing = false
        },
      )
    }

    return false
  }

  const stop = () => {
    clearInterval(timer)
    clearTimeout(deadline)
    input.off("keypress", stop)
    input.off("paste", stop)
  }

  const tick = () => {
    const editor = ctx.renderer.currentFocusedEditor
    const location = ctx.location

    if (!onSession() || !isComposer(editor) || !editor.focused || location === undefined) return

    if (editor.plainText !== text) {
      if (seen || editor.plainText !== "") stop()

      return
    }

    seen = true

    if (!modelsReady(location)) return
    stop()
    ctx.keymap.dispatch("prompt.submit")
  }

  const timer = setInterval(tick, POLL_MS)
  const deadline = setTimeout(stop, GIVE_UP_MS)
  input.on("keypress", stop)
  input.on("paste", stop)

  return stop
}

const INTERRUPT_KEY = "ctrl+y"

const interruptShownSession = (ctx: TuiContext) => {
  const route = ctx.ui.router.current()

  if (route.type === "session" && route.sessionID !== undefined)
    void ctx.client.session.interrupt({ sessionID: route.sessionID }).catch(() => undefined)
}

export default {
  id: "vibest",
  setup: (ctx: TuiContext) => {
    if (!process.env.VIBEST_SESSION_ID) return undefined
    ctx.keymap.layer(() => ({
      mode: "global",
      commands: [{ bind: INTERRUPT_KEY, run: () => interruptShownSession(ctx) }],
    }))
    const session = flag(process.argv, "--session")
    const text = flag(process.argv, "--prompt")

    if (session === undefined || text === undefined || text === "") return undefined
    const stop = submitLaunchPrompt(ctx, session, text)

    return async () => stop()
  },
}
