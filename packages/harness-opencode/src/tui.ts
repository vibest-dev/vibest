import type { Editor, Location, TuiContext } from "./opencode.ts"
import { openFromHome, SCREEN, screenReport } from "./screen.ts"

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

const followScreen = (ctx: TuiContext) => {
  const report = screenReport(ctx)
  const client = ctx.client as any
  const screen = client.rpc(SCREEN)
  screen.events.on("cut", async ({ data }: any) => {
    try {
      await client.session.revert.stage({ sessionID: data.sessionID, messageID: data.messageID, files: false })
      await screen.cut({})
    } catch (error) {
      await screen.cut({ error: String((error as any)?.message ?? JSON.stringify(error)) })
    }
  })
  const timer = setInterval(() => void report(), POLL_MS)
  const off = ctx.data.on("session.created", openFromHome(ctx))

  return () => {
    clearInterval(timer)
    off()
  }
}

export default {
  id: "vibest",
  setup: (ctx: TuiContext) => {
    if (!process.env.VIBEST_SESSION_ID) return undefined
    const session = flag(process.argv, "--session")
    const text = flag(process.argv, "--prompt")
    const unfollow = followScreen(ctx)
    const stop = session === undefined || !text ? undefined : submitLaunchPrompt(ctx, session, text)

    return async () => {
      unfollow()
      stop?.()
    }
  },
}
