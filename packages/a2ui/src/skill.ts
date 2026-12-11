import { ExpressPromptGenerator } from "@a2ui/agent"

import { catalog } from "./catalog.ts"

const signatures = (section: string): ReadonlyArray<string> => {
  const lines =
    new ExpressPromptGenerator([catalog], undefined, ["createSurface"], "v1.0")
      .generateCatalogInstructions()
      .split("## ")
      .find((part) => part.startsWith(section))
      ?.split("\n") ?? []

  return lines.flatMap((line, at) => {
    const call = /^\s*• (\w+)\((.*)\)$/.exec(line)

    if (call === null) return []
    const next = lines.slice(at + 1).findIndex((later) => /^\s*• /.test(later))
    const notes = lines.slice(at + 1, next < 0 ? undefined : at + 1 + next)

    const params = (call[2] ?? "")
      .split(", ")
      .filter((param) => param !== "")
      .map((param) => {
        const name = param.replace(" (static)", "")

        const choices = notes
          .find((note) => note.trimStart().startsWith(`- ${name.replace("?", "")}:`))
          ?.split("Must be one of: ")[1]

        return choices === undefined ? name : `${name}: ${choices.replaceAll("'", '"').replaceAll(", ", " | ")}`
      })

    return [`${call[1]}(${params.join(", ")})`]
  })
}

export const skill = (example: string) => `---
name: attention
description: Ask the person for a decision, a review or help with a blocker through the attention queue, and write the ui they answer with. Read it before you run vibest attention open.
---

# Attention

Attention is the one channel from you to the person. Open an item when you need their decision, review or help, or when
they must know something; then end your execution. Their answer arrives as a message from the user.

\`\`\`sh
vibest attention open '<summary>' [--issue <n>] [--ui <file|->]
vibest attention resolve <id>      # withdraw your own item once you no longer need it
\`\`\`

- Every open is its own item. To replace an item, resolve the old one (\`vibest attention resolve <id>\`) and open a new one.
- When the user dismisses an item of yours or its issue closes, vibest tells you with a notice naming the item; when you withdraw it yourself, nothing is said.
- The summary stands alone. Terminals, \`vibest attention ls\` and every client that cannot draw the ui show only the
  summary, so it says what you need and what the choices are.
- The person can always answer in their own words, whatever the ui offers; read the message you get, not only the exits
  you wrote.
- The person answers with \`vibest attention resolve <id> '<message>'\` or from a client; you get that message.

## The ui

The ui is optional. Write it as A2UI Express in a file and pass it with \`--ui <file>\` (or \`--ui -\` for stdin). vibest
compiles it when you open the item; when it does not fit, nothing is recorded and you get the compiler's error. Fix the
file and open again.

Every way out of the ui is \`Event("reply", userMessage=...)\`. The userMessage is the text sent to you as the person's
answer: write it as the instruction you want to receive, and put what they chose or typed into it with
\`formatString("... \${/path} ...")\`.

### Syntax

- One statement a line. \`root = Component(...)\` is the ui; \`name = Component(...)\` names a part to use by name.
- Arguments are positional in the order below, or \`name=value\`. \`?\` marks an optional one.
- Strings use \`"\` with \`\\n\`; lists \`[a, b]\`; maps \`{label: "A", value: "a"}\`; \`true\`, \`false\`, numbers.
- State: \`$/path = value\` sets a starting value, and \`$/path\` as an argument binds a control to it.
- Text is Markdown. There are no operators: join text with \`formatString\`.
- \`checks=[?required($/path, "why not yet")]\` on a Button disables it, showing the message, until the value is filled.
- ChoicePicker binds a list of the chosen values; its options are \`{label, value}\` maps.
- Enum values are quoted strings: \`variant="longText"\`.

### Components

\`\`\`
${signatures("Positional Component Signatures").join("\n")}
\`\`\`

### Functions

\`\`\`
${signatures("Positional Function Signatures").join("\n")}
\`\`\`

### Example

\`\`\`
${example.trim()}
\`\`\`
`
