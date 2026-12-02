import { type HttpConnector } from "@vibest/client/client"
import { type SocketConnector } from "@vibest/client/socket-connector"
import { type Layout } from "@vibest/schema/layout"
import { Context, Effect, Predicate, Stdio } from "effect"
import { CliOutput, Command } from "effect/cli"
import { type HttpClient } from "effect/http"

import { type Host } from "../host.ts"
import { withErasedInput } from "./runtime-erased.ts"
import type { Spec } from "./spec.ts"

export class RootCommand extends Context.Service<RootCommand, Command.Command.Any>()("@vibest/cli/RootCommand") {}

export type Environment =
  | Command.Environment
  | RootCommand
  | Host
  | Layout
  | SocketConnector.Service
  | HttpConnector.Service
  | HttpClient.HttpClient

export type Input<Value> =
  Value extends Spec.Node<infer _Name, infer Command, infer _Commands>
    ? Input<Command>
    : Value extends Command.Command<infer _Name, infer Input, infer _Context, infer _Error, infer _Requirements>
      ? Input
      : never

type RuntimeHandler = <Input>(input: Input) => Effect.Effect<void, unknown, Environment>

type Loader<Node extends Spec.Any> = () => Promise<{
  default: (input: Input<Node>) => Effect.Effect<void, any, Environment>
}>

export type ProvidedCommand = Command.Command<string, unknown, unknown, unknown, Environment>

export type Handlers<Node extends Spec.Any> = keyof Node["commands"] extends never
  ? Loader<Node>
  : { readonly $?: Loader<Node> } & { readonly [Key in keyof Node["commands"]]: Handlers<Node["commands"][Key]> }

type RuntimeLoader = () => Promise<{ default: RuntimeHandler }>

type RuntimeHandlers =
  | RuntimeLoader
  | { readonly $?: RuntimeLoader; readonly [key: string]: RuntimeHandlers | undefined }

interface LazyHandler {
  readonly spec: Command.Command.Any
  readonly load: RuntimeLoader
}

export function handler<const Node extends Spec.Any, Error>(
  _node: Node,
  run: (input: Input<Node>) => Effect.Effect<void, Error, Environment>,
) {
  return run
}

export function handlers<const Root extends Spec.Any>(root: Root, handlers: Handlers<Root>): Array<LazyHandler>
export function handlers(root: Spec.Any, handlers: RuntimeHandlers): Array<LazyHandler> {
  const result: Array<LazyHandler> = []

  function add(node: Spec.Any, value: RuntimeHandlers | undefined) {
    if (value === undefined) throw new Error(`no handler registered for command ${node.name}`)

    if (Predicate.isFunction(value)) {
      result.push({ spec: node.spec, load: value })

      return
    }

    if (value.$) result.push({ spec: node.spec, load: value.$ })

    for (const [name, child] of Object.entries(node.commands)) add(child, value[name])
  }

  add(root, handlers)

  return result
}

export function run(
  commands: Spec.Any,
  handlers: ReadonlyArray<LazyHandler>,
  options: {
    readonly version: string
    readonly rootFooter?: string
    readonly args?: (args: ReadonlyArray<string>) => ReadonlyArray<string>
  },
) {
  const root = provide(commands, handlers)
  const command = Command.runWith(root, { version: options.version })

  const program = Stdio.Stdio.use(({ args }) =>
    Effect.flatMap(args, (args) => command(options.args?.(args) ?? args)),
  ).pipe(Effect.provideService(RootCommand, root))

  return options.rootFooter === undefined
    ? program
    : program.pipe(Effect.provide(CliOutput.layer(withRootFooter(CliOutput.defaultFormatter(), options.rootFooter))))
}

function withRootFooter(base: CliOutput.Formatter, footer: string): CliOutput.Formatter {
  return {
    ...base,
    formatHelpDoc: (doc) => {
      const help = base.formatHelpDoc(doc)

      return doc.commandPath?.length === 1 ? `${help}\n\n${footer}` : help
    },
  }
}

function provide(node: Spec.Any, handlers: ReadonlyArray<LazyHandler>): ProvidedCommand {
  const handler = handlers.find((handler) => handler.spec === node.spec)

  const spec = handler
    ? node.spec.pipe(
        Command.withHandler((input) => Effect.flatMap(Effect.promise(handler.load), (module) => module.default(input))),
      )
    : node.spec

  const children = Object.values(node.commands).map((child) => {
    const provided = provide(child, handlers)

    return child.group === undefined ? provided : { group: child.group, commands: [provided] }
  })

  if (children.length === 0) return spec

  return withErasedInput(spec.pipe(Command.withSubcommands(children)))
}

export * as Runtime from "./runtime.ts"
