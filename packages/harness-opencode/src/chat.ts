import type { Chat } from "@vibest/schema/chat"

import type { Context, Message } from "./opencode.ts"

const COMPACT = { name: "compact", description: "Compact the conversation" }

const TERMINAL_COMMANDS = [
  "agents",
  "auth",
  "btw",
  "cd",
  "clear",
  "connect",
  "continue",
  "copy",
  "debug",
  "diff",
  "editor",
  "effort",
  "exit",
  "export",
  "find",
  "fork",
  "help",
  "highlights",
  "login",
  "mcps",
  "models",
  "new",
  "open",
  "pair",
  "plugins",
  "project",
  "projects",
  "q",
  "quit",
  "redo",
  "reload",
  "rename",
  "restart",
  "resume",
  "sessions",
  "settings",
  "skills",
  "stats",
  "status",
  "terminal",
  "themes",
  "thinking",
  "timeline",
  "undo",
  "update",
  "usage",
  "variants",
  "web",
  "worktrees",
]

type ChatContext = Pick<Context, "location" | "command" | "skill"> & {
  readonly model: Pick<Context["model"], "list">
  readonly session: Pick<Context["session"], "get" | "context" | "switchModel" | "command" | "compact" | "prompt">
}

export const compacts = (control: Chat.Control) => control.type === "command" && control.name === COMPACT.name

const tokensOf = (messages: ReadonlyArray<Message>, reverted: string | undefined) => {
  const end = reverted === undefined ? messages.length : messages.findIndex(({ id }) => id === reverted)

  if (end < 0) return null
  const now = messages.slice(0, end)
  const compacted = now.findLastIndex(({ type, status }) => type === "compaction" && status === "completed")
  const used = now.slice(compacted + 1).findLast(({ type, tokens }) => type === "assistant" && tokens !== undefined)

  if (used?.tokens === undefined) return null
  const { input, output, reasoning, cache } = used.tokens

  return input + output + reasoning + cache.read + cache.write
}

export const factsOf = async (
  ctx: ChatContext,
  sessionID: string,
  known?: ReadonlyArray<Message>,
): Promise<Chat.Facts> => {
  const location = { directory: ctx.location.directory }

  const [{ model, revert }, models, commands, skills, messages] = await Promise.all([
    ctx.session.get({ sessionID }),
    ctx.model.list({ location }),
    ctx.command.list({ location }),
    ctx.skill.list({ location }),
    known ?? ctx.session.context({ sessionID }),
  ])

  const info = models.data.find((each) => each.id === model?.id && each.providerID === model.providerID)
  const efforts = (info?.variants ?? []).map(({ id }) => id)

  return {
    model: model === undefined ? null : { provider: model.providerID, model: model.id },
    effort: efforts.find((each) => each === model?.variant) ?? null,
    efforts,
    context: info === undefined ? null : { tokens: tokensOf(messages, revert?.messageID), window: info.limit.context },
    commands: [
      COMPACT,
      ...commands.data.map(({ name, description }) => ({ name, description: description ?? "" })),
      ...skills.data
        .filter(({ id }) => !commands.data.some(({ name }) => name === id))
        .map(({ id, description }) => ({ name: id, description: description ?? "" })),
    ],
    terminalCommands: TERMINAL_COMMANDS,
  }
}

export const obey = async (ctx: ChatContext, sessionID: string, control: Chat.Control): Promise<void> => {
  switch (control.type) {
    case "model":
      return ctx.session.switchModel({
        sessionID,
        model: { providerID: control.provider ?? "", id: control.model },
      })
    case "effort": {
      const { model } = await ctx.session.get({ sessionID })

      if (model === undefined) throw new Error("OpenCode has no model in use")

      return ctx.session.switchModel({ sessionID, model: { ...model, variant: control.effort } })
    }

    case "command": {
      const { name, args: text } = control

      if (compacts(control)) {
        if (text !== "") throw new Error("OpenCode takes no text after /compact")
        await ctx.session.compact({ sessionID, delivery: "queue" })

        return
      }

      const { data } = await ctx.command.list({ location: { directory: ctx.location.directory } })

      if (data.some((command) => command.name === name))
        return ctx.session.command({ sessionID, name, text, delivery: "queue" })

      return ctx.session.prompt({
        sessionID,
        text: `@${name} ${text}`.trim(),
        skills: [{ id: name }],
        delivery: "queue",
      })
    }
  }
}
