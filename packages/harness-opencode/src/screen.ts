import { messageOf } from "@vibest/schema/error"

import type { Context, ScreenDefinition, SessionCreated, Shown, TuiContext } from "./opencode.ts"

const text = { type: "string" }

export const SCREEN: ScreenDefinition = {
  id: "vibest.screen",
  methods: {
    shown: {
      input: {
        type: "object",
        properties: {
          session: text,
          model: {
            type: "object",
            properties: { providerID: text, id: text, variant: text },
            required: ["providerID", "id"],
          },
        },
      },
      output: { type: "object" },
    },
    rewound: {
      input: {
        type: "object",
        properties: { rewindId: text, failure: { type: ["string", "null"] } },
        required: ["rewindId", "failure"],
      },
      output: { type: "object" },
    },
  },
  events: {
    rewind: {
      schema: {
        type: "object",
        properties: { sessionID: text, messageID: text, rewindId: text },
        required: ["sessionID", "messageID", "rewindId"],
      },
    },
  },
}

export const sessionShown = async (
  ctx: { readonly location: Context["location"]; readonly session: Pick<Context["session"], "create"> },
  { session, model }: Shown,
) =>
  session ??
  (
    await ctx.session.create({
      location: { directory: ctx.location.directory },
      ...(model !== undefined && { model }),
      metadata: { vibest: {} },
    })
  ).id

export const followRewinds = ({ client }: Pick<TuiContext, "client">) => {
  const screen = client.rpc(SCREEN)

  return screen.events.on("rewind", async ({ data: { sessionID, messageID, rewindId } }) => {
    const failure = await (async () => {
      const { revert } = await client.session.get({ sessionID })

      if ((revert?.files?.length ?? 0) > 0) return "The agent cannot go back to before this message"
      await client.session.revert.stage({ sessionID, messageID, files: false })

      return null
    })().catch(messageOf)

    await screen.rewound({ rewindId, failure })
  })
}

type Screen = Pick<TuiContext, "client"> & { readonly ui: Pick<TuiContext["ui"], "router" | "model"> }

export const screenReport = (ctx: Screen) => {
  const screen = ctx.client.rpc(SCREEN)
  let told = ""

  return async () => {
    const { type, sessionID } = ctx.ui.router.current()

    if (type !== "home" && type !== "session") return
    const model = ctx.ui.model.current()

    const shown: Shown = {
      ...(sessionID !== undefined && { session: sessionID }),
      ...(model !== undefined && {
        model: {
          providerID: model.providerID,
          id: model.modelID,
          ...(model.variant !== undefined && { variant: model.variant }),
        },
      }),
    }

    const now = JSON.stringify(shown)

    if (now === told) return
    told = now
    await screen.shown(shown).catch(() => {
      told = ""
    })
  }
}

export const openFromHome =
  ({ ui }: { readonly ui: Pick<TuiContext["ui"], "router"> }) =>
  ({ data: { sessionID, metadata } }: SessionCreated) => {
    if (metadata?.vibest !== undefined && ui.router.current().type === "home")
      ui.router.navigate({ type: "session", sessionID })
  }
