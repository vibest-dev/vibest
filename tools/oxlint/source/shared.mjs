const DISABLE_DIRECTIVE = /^\s*(?:oxlint|eslint)-disable(?:-next-line|-line)?(?:\s+(?<body>[\s\S]*))?$/u

export const parseDisableDirective = (commentValue) => {
  const match = DISABLE_DIRECTIVE.exec(commentValue.trim())

  if (match?.groups === undefined) return null
  const rulePart = (match.groups.body ?? "").replace(/\s+--\s+[\s\S]*$/u, "").trim()

  if (rulePart === "") return { rules: null }

  const rules = rulePart
    .split(",")
    .map((part) => part.trim().split(/\s+/u)[0] ?? "")
    .filter((name) => name.length > 0)

  return { rules }
}
