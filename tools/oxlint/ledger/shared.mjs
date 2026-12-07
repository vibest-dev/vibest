import { Predicate } from "effect"

export const isSource = (file) =>
  /\/packages\/.+\/src\//.test(file) && !file.includes("/packages/testkit/src/") && !file.endsWith(".test.ts")

export const normalized = (context) => context.filename.replaceAll("\\", "/")

export const textRule = ({ matches, exempt, message }) => ({
  create(context) {
    const file = normalized(context)

    if (!isSource(file) || exempt.some((part) => file.includes(part))) return {}

    const check = (node, text) => {
      if (Predicate.isString(text) && matches(text)) context.report({ node, message })
    }

    return {
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked),
    }
  },
})

export const approvedOperations = (file, operations) => {
  const approved = operations.find((operation) => file.endsWith(operation.file))
  let used = 0

  return (text) => {
    if (approved === undefined || !approved.accepts(text) || used >= approved.count) return false
    used++

    return true
  }
}

export const isSqlBuilder = (node) => node?.name === "sql" || node?.property?.name === "sql"
