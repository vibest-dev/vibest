interface Api {
  readonly client: {
    readonly session: {
      readonly promptAsync: (input: {
        readonly sessionID: string
        readonly parts: ReadonlyArray<{ readonly type: "text"; readonly text: string }>
      }) => Promise<object>
    }
  }
}

const flag = (argv: ReadonlyArray<string>, name: string) => {
  const at = argv.lastIndexOf(name)

  return at < 0 ? undefined : argv[at + 1]
}

export default {
  id: "vibest",
  tui: async (api: Api) => {
    if (!process.env.VIBEST_SESSION_ID) return
    const sessionID = flag(process.argv, "--session")
    const text = flag(process.argv, "--prompt")

    if (sessionID !== undefined && text)
      await api.client.session.promptAsync({ sessionID, parts: [{ type: "text", text }] })
  },
}
