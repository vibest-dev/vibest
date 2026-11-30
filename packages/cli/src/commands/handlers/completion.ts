import { Console } from "effect"
import { Completions } from "effect/cli"

import { RootCommand, Runtime } from "../../framework/runtime.ts"
import { Commands } from "../commands.ts"

export default Runtime.handler(Commands.commands.completion, ({ shell }) =>
  RootCommand.use((root) => Console.log(Completions.generate(root.name, shell, Completions.fromCommand(root)))),
)
