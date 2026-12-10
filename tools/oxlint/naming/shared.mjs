import { normalized } from "../shared.mjs"

export const RULES = ".agents/rules/http-api-and-naming.md"

export const isContract = (context) => /\/packages\/(protocol|schema)\/src\//.test(normalized(context))
