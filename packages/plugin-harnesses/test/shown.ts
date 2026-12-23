import type { Transcript as T } from "@vibest/schema/transcript"

const resultOf = (part: T.ToolPart) => {
  switch (part.state) {
    case "output-available":
      return part.output
    case "output-error":
      return part.errorText
    case "input-available":
      return ""
  }
}

const shown = (part: T.Part) => {
  switch (part.type) {
    case "text":
      return `text:${part.text}`
    case "reasoning":
      return `reasoning:${part.text}`
    case "file":
      return `file:${part.mediaType}:${part.url}`
    case "dynamic-tool":
      return ["tool", part.toolName, part.state, resultOf(part), part.callProviderMetadata.vibest.title].join(":")
    case "data-vibest-edit":
      return `edit:${part.data.path}:+${part.data.added}-${part.data.removedUnknown ? "?" : part.data.removed}`
    case "data-vibest-todos":
      return `todos:${part.data.items.map((item) => `${item.status}=${item.text}`).join()}`
    case "data-vibest-background":
      return `background:${part.data.text}`
    case "data-vibest-notice":
      return `notice:${part.data.kind}:${part.data.text}`
  }
}

export const conversation = (messages: ReadonlyArray<T.Message>) => messages.map((m) => [m.role, m.parts.map(shown)])
