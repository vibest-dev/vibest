export function register(on) {
  on("session.start", async ($, event, next) => {
    await $.command.register({ name: "cut", description: "Rewind to before the second message" })
    return next(event)
  })

  on("command.run", async ($, event, next) => {
    if (event.command !== "cut") return next(event)

    const id = await $.session.id()
    const rows = await $.session.messages({ id })

    if (rows && rows.deny) return { text: "cut-deny " + rows.deny }

    const list = Array.isArray(rows) ? rows : []
    let second = -1
    let seen = 0

    for (let i = 0; i < list.length; i++) {
      const text = list[i].text || ""
      if (list[i].role === "user" && text.includes("word-")) {
        seen += 1
        if (seen === 2) {
          second = i
          break
        }
      }
    }

    if (second < 1) return { text: "cut-missing " + list.length }

    const kept = []
    for (let i = 0; i < second; i++) {
      const row = list[i]
      if (!row.handle) return { text: "cut-no-handle " + (row.role || "") }
      kept.push({
        role: row.role,
        text: row.text,
        toolUses: row.toolUses || [],
        ...(row.toolResults ? { toolResults: row.toolResults } : {}),
        handle: row.handle,
      })
    }

    if (kept.length < 1) return { text: "cut-empty" }

    const loaded = await $.session.load({ id, messages: kept })
    if (loaded && loaded.skip) return { text: "cut-skip " + loaded.skip }

    await $.prompt.submit({ text: "word-two-new" })
    return { text: "cut-done " + (loaded && loaded.id ? loaded.id : id) }
  })
}
