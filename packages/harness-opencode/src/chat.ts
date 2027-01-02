import type { Facts } from "@vibest/schema/harness-state"
import type { Taken } from "@vibest/schema/session"
import type { SessionModel } from "@vibest/schema/session-model"

import type { Context, Message, Shown } from "./opencode.ts"

const COMPACT = { name: "compact", description: "Compact the conversation", terminal: false }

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

type Command = NonNullable<Taken["command"]>

export const compacts = ({ name }: Command) => name === COMPACT.name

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

export const turnOf = (messages: ReadonlyArray<Message>, after?: string): SessionModel.ContextUsage["turn"] => {
  const counted = messages.findIndex(({ id }) => id === after)
  const start = counted < 0 ? messages.findLastIndex(({ type }) => type === "user") : counted

  const answers = messages.slice(start + 1).filter(({ type }) => type === "assistant")

  const sum = (of: (message: Message) => number | undefined) =>
    answers.reduce((total, message) => total + (of(message) ?? 0), 0)

  const written = sum(({ tokens }) => tokens && tokens.output + tokens.reasoning)
  const cached = sum(({ tokens }) => tokens?.cache.read)
  const cost = sum((message) => message.cost)

  return written + cached === 0 ? undefined : { written, cached, ...(cost > 0 && { cost }) }
}

export interface Conversation {
  readonly session: string
  readonly messages: ReadonlyArray<Message>
}

const opened = async (ctx: ChatContext, { session, model }: Shown, read: Conversation | undefined) => {
  if (session === undefined) return { model, messages: [] }

  const [{ model: used, revert }, messages] = await Promise.all([
    ctx.session.get({ sessionID: session }),
    read?.session === session ? read.messages : ctx.session.context({ sessionID: session }),
  ])

  return { model: used, reverted: revert?.messageID, messages }
}

export const factsOf = async (ctx: ChatContext, shown: Shown, read?: Conversation): Promise<Facts> => {
  const location = { directory: ctx.location.directory }

  const [{ model, reverted, messages }, models, commands, skills] = await Promise.all([
    opened(ctx, shown, read),
    ctx.model.list({ location }),
    ctx.command.list({ location }),
    ctx.skill.list({ location }),
  ])

  const info = models.data.find((each) => each.id === model?.id && each.providerID === model.providerID)
  const variant = info?.variants.find(({ id }) => id === model?.variant)?.id ?? null
  const measured = tokensOf(messages, reverted)

  return {
    ...(model !== undefined && { model: { providerId: model.providerID, id: model.id, variant } }),
    usage: info === undefined || measured === null ? null : { window: { measured, limit: info.limit.context } },
    variants: models.data.map(({ providerID, id, name, variants }) => ({
      providerId: providerID,
      id,
      name,
      variants: variants.map((each) => each.id),
    })),
    commands: [
      COMPACT,
      ...commands.data.map(({ name, description }) => ({ name, description: description ?? "", terminal: false })),
      ...skills.data
        .filter(({ id }) => !commands.data.some(({ name }) => name === id))
        .map(({ id, description }) => ({ name: id, description: description ?? "", terminal: false })),
      ...TERMINAL_COMMANDS.map((name) => ({ name, description: "", terminal: true })),
    ],
  }
}

export const switchModel = async (
  ctx: ChatContext,
  sessionID: string,
  { model, variant }: Pick<SessionModel.Switch, "model" | "variant">,
): Promise<void> => {
  const [{ model: used }, { data }] = await Promise.all([
    ctx.session.get({ sessionID }),
    ctx.model.list({ location: { directory: ctx.location.directory } }),
  ])

  const wanted = model === null ? used : { providerID: model.providerId, id: model.id }
  const info = data.find(({ providerID, id }) => id === wanted?.id && providerID === wanted.providerID)

  if (info === undefined) throw new Error(`OpenCode has no model ${wanted?.id ?? "in use"}`)

  if (variant !== null && !info.variants.some(({ id }) => id === variant))
    throw new Error(`${info.id} has no effort ${variant}`)

  return ctx.session.switchModel({
    sessionID,
    model: { providerID: info.providerID, id: info.id, ...(variant !== null && { variant }) },
  })
}

export const runCommand = async (ctx: ChatContext, sessionID: string, { name, text }: Command): Promise<void> => {
  if (name === COMPACT.name) {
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
