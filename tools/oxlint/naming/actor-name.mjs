import { normalized } from "../shared.mjs"
import { RULES } from "./shared.mjs"

const SCOPE = /\/(packages\/[^/]+\/(src|fakes)|apps\/[^/]+\/src|e2e\/src|tools\/[^/]+\/src)\//
const RETIRED = /^([A-Z][A-Za-z0-9]*)?(Sender|From)$/

export const actorName = {
  create(context) {
    if (!SCOPE.test(normalized(context))) return {}
    const message = `Who did or sent something is an Actor (SessionActor, UserActor, PluginActor, VibestActor); no type is named *Sender or *From (${RULES} section 4).`

    const check = (id) => {
      if (id?.type === "Identifier" && RETIRED.test(id.name)) context.report({ node: id, message })
    }

    return {
      TSTypeAliasDeclaration: (node) => check(node.id),
      TSInterfaceDeclaration: (node) => check(node.id),
      ClassDeclaration: (node) => check(node.id),
      VariableDeclarator: (node) => check(node.id),
    }
  },
}
