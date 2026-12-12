import { ExpressPromptGenerator } from "@a2ui/agent"

import { catalog } from "./catalog.ts"
import { COMPONENTS, FUNCTIONS } from "./components.ts"

const promptCatalog = catalog.copyWith({ instructions: "" })

export const skill = (example: string) => {
  const generated = new ExpressPromptGenerator(
    [promptCatalog],
    { [promptCatalog.id]: `<a2ui>\nsurface("main")\n${example.trim()}\n</a2ui>\n` },
    ["createSurface", "updateDataModel"],
    "v1.0",
  )
    .generate()
    .trimEnd()

  return `---
name: a2ui
description: Write a ui as A2UI Express for the components vibest compiles. Read it when you write a ui, including the file for vibest attention open --ui.
---

# A2UI

Only these components work: ${COMPONENTS.join(", ")}. Only these functions work: ${FUNCTIONS.join(", ")}. Every action is \`Event("reply", userMessage=...)\`. The compiler rejects any other component, function or action, including a name the rules below mention.

The ui is one file of A2UI Express: the block the rules below describe. Pass that file to the command that asks for a ui. A markdown fence is not Express and does not compile.

\`userMessage\` is the text sent back as the answer: write it as the instruction you want to receive, and put what they chose or typed into it with \`formatString\`.

${generated}
`
}
