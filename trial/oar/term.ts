import xterm from "@xterm/headless"

export const squeeze = (s: string) => s.replace(/\s+/g, "")

export const until = async <T>(what: string, look: () => T | undefined | false | Promise<T | undefined | false>, ms = 60_000) => {
  const end = Date.now() + ms

  for (;;) {
    const found = await look()

    if (found !== undefined && found !== false) return found

    if (Date.now() > end) throw new Error(`${what}: not within ${ms} ms`)
    await Bun.sleep(100)
  }
}

export const openTerminal = (argv: ReadonlyArray<string>, options: { cwd: string; env: Record<string, string> }) => {
  const cols = 120
  const rows = 40
  const screen = new xterm.Terminal({ cols, rows, scrollback: 5000, allowProposedApi: true })

  const child = Bun.spawn([...argv], {
    ...options,
    terminal: { cols, rows, data: (_terminal, bytes) => screen.write(bytes) },
  })

  const terminal = child.terminal!

  const write = (s: string) => {
    if (!terminal.closed) terminal.write(s)
  }

  screen.onData(write)

  const read = () => {
    const buffer = screen.buffer.active

    return Array.from({ length: buffer.length }, (_, y) => buffer.getLine(y)?.translateToString(true) ?? "")
      .join("\n")
      .trimEnd()
  }

  const shows = (marker: string, ms = 60_000) =>
    until(`"${marker}" on the screen`, () => squeeze(read()).includes(squeeze(marker)), ms).catch((e: Error) => {
      throw new Error(`${e.message}; exit ${child.exitCode}; its screen:\n${read().replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").slice(-3000)}`)
    })

  return {
    pid: child.pid,
    read,
    write,
    shows,
    exited: () => child.exitCode !== null || child.signalCode !== null,
    type: async (s: string) => {
      write(s)
      await shows(s)
      await Bun.sleep(700)
      write("\r")
    },
    /** What closing a pane does: the program loses its terminal and gets SIGHUP. */
    end: async () => {
      const from = Date.now()
      child.kill("SIGHUP")
      const gone = await Promise.race([child.exited.then(() => true), Bun.sleep(15_000).then(() => false)])

      if (!gone) child.kill("SIGKILL")
      await child.exited

      if (!terminal.closed) terminal.close()

      return gone ? `ended ${Date.now() - from} ms after SIGHUP` : "did not end within 15 s after SIGHUP, killed"
    },
  }
}
