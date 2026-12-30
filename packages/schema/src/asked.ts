import type { Form } from "./form.ts"
import type { Permission } from "./permission.ts"

export type Request = Permission.Info | Form.Info

export const WAITS_FOR_ANSWER = "Waits for your answer"

const ACTIONS = new Map([
  ["command", "Run a command"],
  ["edit", "Edit a file"],
  ["read", "Read a file"],
  ["search", "Search"],
  ["web", "Access the web"],
  ["agent", "Start an agent"],
])

export const markdownHeading = (text: string): string =>
  /^ {0,3}#{1,6}[ \t]+(.+)$/m
    .exec(text)?.[1]
    ?.replace(/[ \t]+#+[ \t]*$/, "")
    .trim() ?? ""

export const askedLine = (request: Request, directory = ""): string => {
  if ("fields" in request) {
    if (request.metadata.kind === "plan") {
      const heading = markdownHeading(request.description ?? "")

      return heading ? `${request.title}: ${heading}` : request.title
    }

    return request.fields[0]?.description ?? request.title
  }

  const { action } = request
  const folder = directory === "" ? "" : directory.endsWith("/") ? directory : `${directory}/`
  const title = folder !== "" && request.title.startsWith(folder) ? request.title.slice(folder.length) : request.title
  const detail = request.detail.trimEnd()
  const verb = ACTIONS.get(action)
  const repeats = action === "command" && detail.startsWith(title.replace(/…$/, ""))

  return !verb ? title || action : !title || repeats ? verb : `${verb}: ${title}`
}
