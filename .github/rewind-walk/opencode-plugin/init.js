import { client, define } from "opencode:plugin"

export default define((setup) => {
  setup.command(
    { name: "walk.cut", title: "Rewind", slash: "cut", palette: true, arguments: true },
    async (host, input) => {
      const keep = typeof input === "string" && input.includes("keep")
      const listed = await client.session.list({ limit: 1, order: "desc" })
      const sessionID = listed && listed.data && listed.data[0] && listed.data[0].id
      if (!sessionID) {
        host.toast({ variant: "error", message: "cut-no-session" })
        return
      }
      const messages = await client.session.context({ sessionID })
      const users = (messages || []).filter((message) => message.type === "user" || message.role === "user")
      const second = users[1]
      const messageID = second && (second.id || (second.info && second.info.id))
      if (!messageID) {
        host.toast({ variant: "error", message: "cut-missing " + users.length })
        return
      }
      await client.session.revert.stage({
        sessionID,
        messageID,
        ...(keep ? { files: false } : {}),
      })
      await client.session.prompt({ sessionID, text: "word-two-new", delivery: "queue" })
      host.toast({ variant: "success", message: keep ? "cut-keep" : "cut-files" })
    },
  )
})
