import module from "node:module"
import path from "node:path"

import {
  CatalogConfig,
  ComponentPruningTransformer,
  ExpressParser,
  ExpressPromptGenerator,
  FunctionPruningTransformer,
  Skill,
} from "@a2ui/agent"

const COMPONENTS = [
  "Column",
  "Row",
  "Card",
  "Divider",
  "Text",
  "Image",
  "Button",
  "TextField",
  "CheckBox",
  "ChoicePicker",
]

const FUNCTIONS = ["formatString", "required", "and", "or", "not"]

const core = module
  .createRequire(module.createRequire(import.meta.url).resolve("@a2ui/agent"))
  .resolve("@a2ui/web_core")

const catalog = CatalogConfig.fromPath(
  path.join(core.slice(0, core.lastIndexOf("/src/")), "src/v1_0/schemas/catalogs/basic/catalog.json"),
  [new ComponentPruningTransformer(COMPONENTS), new FunctionPruningTransformer(FUNCTIONS)],
).transformedCatalog

const mod = path.join(import.meta.dir, "src/mods/vibest-genui")
const dir = path.join(mod, "cards")

const cards = await Promise.all(
  [...new Bun.Glob("*.a2ui").scanSync(dir)].sort().map(async (file) => {
    const [summary, ...rest] = (await Bun.file(path.join(dir, file)).text()).trim().split("\n")

    return { name: file.replace(/^\d+-|\.a2ui$/g, ""), summary: summary.replace(/^-- /, ""), express: rest.join("\n") }
  }),
)

const parser = new ExpressParser([catalog], "main", "v1.0")

const signatures = (section: string): string[] => {
  const lines = new ExpressPromptGenerator([catalog], undefined, ["createSurface"], "v1.0")
    .generateCatalogInstructions()
    .split("## ")
    .find((part) => part.startsWith(section))
    ?.split("\n")

  return (lines ?? []).flatMap((line, at) => {
    const call = /^\s*• (\w+)\((.*)\)$/.exec(line)

    if (!call) return []

    const own = lines?.slice(at + 1).findIndex((next) => /^\s*• /.test(next)) ?? -1
    const notes = lines?.slice(at + 1, own < 0 ? undefined : at + 1 + own) ?? []

    const params = call[2]
      .split(", ")
      .filter(Boolean)
      .map((param) => {
        const name = param.replace(" (static)", "")

        const choices = notes
          .find((note) => note.trimStart().startsWith(`- ${name.replace("?", "")}:`))
          ?.split("Must be one of: ")[1]

        return choices ? `${name}: ${choices.replaceAll("'", '"').replaceAll(", ", " | ")}` : name
      })

    return [`${call[1]}(${params.join(", ")})`]
  })
}

const example = cards.find((card) => card.name === "decision")?.express ?? ""

const skill = new Skill({
  name: "genui",
  description:
    "Write the card a person sees when you need their decision, as A2UI Express: what they should know, the controls to answer with, and the exact reply each answer sends back to you. Read before writing such a card.",
  content: `# Cards for a person's decision

Write the card as A2UI Express in a file. vibest compiles it and returns the compiler's error when it does not fit.

Every way out of the card is \`Event("reply", userMessage=...)\`. The userMessage is the text sent back to you as the
person's reply: write it as the instruction you want to receive, and put what they chose or typed into it with
\`formatString("... \${/path} ...")\`.

## Syntax

- One statement a line. \`root = Component(...)\` is the card; \`name = Component(...)\` names a part to use by name.
- Arguments are positional in the order below, or \`name=value\`. \`?\` marks an optional one.
- Strings use \`"\` with \`\\n\`; lists \`[a, b]\`; maps \`{label: "A", value: "a"}\`; \`true\`, \`false\`, numbers.
- State: \`$/path = value\` sets a starting value, and \`$/path\` as an argument binds a control to it.
- Text is Markdown. No operators: join text with \`formatString\`.
- \`checks=[?required($/path, "why not yet")]\` on a Button disables it, showing the message, until the value is filled.
- ChoicePicker binds a list of the chosen values; its options are \`{label, value}\` maps.

## Components

${signatures("Positional Component Signatures").join("\n")}

## Functions

${signatures("Positional Function Signatures").join("\n")}

## Example

\`\`\`
${example}
\`\`\`
`,
})

const samples = cards.map((card) => {
  try {
    return { ...card, messages: parser.compile(card.express) }
  } catch (error) {
    return { ...card, errors: [String(error instanceof Error ? error.message : error)] }
  }
})

await Bun.write(path.join(mod, "SKILL.md"), skill.toMarkdown())

await Bun.write(path.join(mod, "samples.json"), JSON.stringify({ skill: skill.toMarkdown(), samples }, null, 2) + "\n")

for (const s of samples)
  console.log(
    s.name,
    "express",
    s.express.length,
    "errors" in s ? s.errors : "json " + JSON.stringify(s.messages).length,
  )
