export const markdownDocument = (text: string) => {
  const header = /^---[ \t]*\r?\n([\s\S]*?\n)---[ \t]*(?:\r?\n|$)/.exec(text)
  const body = header ? text.slice(header[0].length) : text

  const title = /^title:[ \t]*(.+)$/im
    .exec(header?.[1] ?? "")?.[1]
    ?.trim()
    .replace(/^(["'])(.*)\1$/, "$2")

  const heading = /^ {0,3}#{1,6}[ \t]+(.+)$/m
    .exec(body)?.[1]
    ?.replace(/[ \t]+#+[ \t]*$/, "")
    .trim()

  return { body, title: title || heading }
}
