import module from "node:module"
import path from "node:path"

import {
  CatalogConfig,
  ComponentPruningTransformer,
  ExpressParser,
  ExpressFormat,
  FunctionPruningTransformer,
  SkillGenerator,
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

const skill = new SkillGenerator(new ExpressFormat([catalog], { version: "v1.0" })).generateSkill({
  name: "genui",
  description:
    "Write the card a person sees when you need their decision, as A2UI Express: what they should know, the controls to answer with, and the exact reply each answer sends back to you. Read before writing such a card.",
})

skill.content = `# Cards for a person's decision

Write the card as A2UI Express in a file; the \`<a2ui>\` tags are optional there. vibest compiles and checks it, and
returns the compiler's error when it does not fit the catalog below.

Every way out of the card is \`Event("reply", userMessage=...)\`. The userMessage is the text sent back to you as the
person's reply, so write it as the instruction you want to receive, and put what they chose or typed into it with
\`formatString("... \${/path} ...")\`. A control whose answer is not ready yet takes \`checks=[?required($/path, "why")]\`.

${skill.content}`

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
