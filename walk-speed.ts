// A key in a terminal until the window shows it: that terminal alone, four in one project, four in two projects, in turns.
export default async (all: any) => {
  const { input, shown, tap, row, elements, snap, drag, check, desktop, keys } = all
  const speed = async (...args: string[]) => {
    const proc = Bun.spawn(["/tmp/speed/speed", ...args], { stdout: "pipe", stderr: "pipe" })
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return (out + err).trim()
  }
  const pid = String(desktop().pid)
  await Bun.$`osascript -e ${'tell application "System Events" to set frontmost of (first process whose unix id is ' + pid + ") to true"}`.nothrow().quiet()
  await Bun.sleep(1000)
  const run = async (line: string) => {
    await input({ type: "type", text: line })
    await input({ type: "key", name: "Enter" })
    await Bun.sleep(1500)
  }
  const plus = async (project: string) => {
    const [x, y, w, h] = (await shown())[project]
    const inside = (rect: number[]) => rect[0]! >= x && rect[0]! < x + w && rect[1]! >= y && rect[1]! < y + h
    const own = (await elements()).find((each: any) => each.key === "new-session" && inside(each.rect))
    await input({ type: "tap", x: own.rect[0] + own.rect[2] / 2, y: own.rect[1] + own.rect[3] / 2 })
    await tap("new-terminal")
    await Bun.sleep(2000)
  }
  const measure = async (what: string) => {
    await Bun.write("/tmp/speed/heard.txt", "")
    const said = await speed("seen", pid, "100", "400")
    console.log("SPEED " + what + ": " + said)
    await snap("speed-" + what.replaceAll(" ", "-"))
    return said
  }
  const own = async (project: string) => { const [x, y, w, h] = (await shown())[project]; await input({ type: "tap", x: x + w / 2, y: y + h * 0.7 }) }

  // market alone with the terminal that is typed into.
  await tap(row("notes"))
  await tap(row("market"))
  for (const name of Object.keys(await shown())) if (name !== "market") await tap("project-out-" + keys[name])
  await plus("market")
  await run("python3 -I /tmp/speed/echo.py 2000")
  for (const round of ["1", "2"]) {
    await measure("one terminal round " + round)
    await drag(row("shop"), "market", "right")
    if (round === "1") { await plus("shop"); await run("python3 -I /tmp/speed/printer.py") }
    await drag(row("docs"), "shop", "below")
    if (round === "1") { await plus("docs"); await run("python3 -I /tmp/speed/printer.py") }
    await drag(row("notes"), "market", "below")
    if (round === "1") { await plus("notes"); await run("python3 -I /tmp/speed/printer.py") }
    await own("market")
    await measure("four projects three print round " + round)
    for (const name of ["shop", "docs", "notes"]) await tap("project-out-" + keys[name])
    await own("market")
  }
  // The same four as panes of one tab, which is how it was before.
  for (const [step, from] of [["pane.split-right", undefined], ["pane.split-down", undefined], ["pane.split-down", "pane.left"]] as const) {
    if (from) await input({ menu: from })
    await input({ menu: step })
    await Bun.sleep(2000)
    await run("python3 -I /tmp/speed/printer.py")
  }
  // Back to the one that is typed into, at the top on the left.
  await input({ menu: "pane.up" })
  for (const round of ["1", "2"]) await measure("four in one project three print round " + round)
  check(true, "typing was measured, see SPEED")
}
