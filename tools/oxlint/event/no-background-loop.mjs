import { isSource, normalized } from "./shared.mjs"

const loopFiles = ["/packages/core/src/", "/packages/server/src/"]

const approvedLoops = [
  { file: "/packages/core/src/plugin/supervisor.ts", kind: "Effect.forever", count: 1 },
  { file: "/packages/server/src/sse.ts", kind: "Stream.tick", count: 1 },
]

const boundedRepeat = /\b(until|while|times)\b/

const member = (node, object, property) =>
  node?.type === "MemberExpression" && node.object.name === object && node.property.name === property

export const noBackgroundLoop = {
  create(context) {
    const file = normalized(context)

    if (!isSource(file) || !loopFiles.some((part) => file.includes(part))) return {}
    const used = {}

    const approved = (kind) => {
      const loop = approvedLoops.find((l) => file.endsWith(l.file) && l.kind === kind)
      used[kind] = (used[kind] ?? 0) + 1

      return loop !== undefined && used[kind] <= loop.count
    }

    const report = (node, loopKind) =>
      context.report({ node, message: `No background loop (${loopKind}): vibestd does nothing between events.` })

    return {
      Identifier(node) {
        if (node.name === "setInterval") report(node, "setInterval")
      },
      Literal(node) {
        if (node.value === "setInterval") report(node, "setInterval")
      },
      MemberExpression(node) {
        if (member(node, "Effect", "forever") && !approved("Effect.forever")) report(node, "Effect.forever")

        if (member(node, "Stream", "tick") && !approved("Stream.tick")) report(node, "Stream.tick")
      },
      CallExpression(node) {
        if (member(node.callee, "Effect", "schedule")) report(node, "Effect.schedule")

        if (
          member(node.callee, "Effect", "repeat") &&
          !boundedRepeat.test(context.sourceCode.getText(node)) &&
          !approved("Effect.repeat")
        )
          report(node, "Effect.repeat without until, while or times")
      },
    }
  },
}
