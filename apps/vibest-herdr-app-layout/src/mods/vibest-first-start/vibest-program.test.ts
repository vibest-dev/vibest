import { NOT_CONNECTED } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { VibestProgram } from "./vibest-program.ts"

const setup = () => {
  const commands: string[] = []
  const late: Array<() => void> = []
  const told: string[] = []
  const running: Promise<void>[] = []

  const program = new VibestProgram(async (_command, args) => {
    commands.push(args?.at(-1)?.split("; ").at(-1) ?? "")

    return { code: 0, stdout: "", stderr: "" }
  })

  const view = (name: string) => ({
    notify: (): void => void told.push(name),
    spawn: (task: (after: (ms: number, then: () => void) => void) => Promise<void>): void =>
      void running.push(task((_ms, then) => void late.push(then))),
  })

  const popup = view("popup")
  const page = view("page")

  program.join(popup)
  program.join(page)

  return { commands, late, told, program, popup, page, settled: () => Promise.all(running) }
}

describe("the vibest program", () => {
  it("is looked for once for the popup and the page, and both hear of it", async () => {
    const { commands, told, program, popup, page, settled } = setup()

    program.follow(NOT_CONNECTED, popup)
    program.follow(NOT_CONNECTED, page)
    await settled()
    program.follow(NOT_CONNECTED, page)
    expect(commands).toEqual(["command -v vibest"])
    expect(program.installed).toBe(true)
    expect(told).toEqual(["popup", "page"])
  })

  it("ends Starting… when Vibest does not answer after its start", async () => {
    const { commands, late, program, popup, page, settled } = setup()

    program.start(popup)
    program.start(page)
    await settled()
    expect(commands).toEqual(["exec vibest server start"])
    expect(program).toMatchObject({ starting: true, failed: false })
    late[0]!()
    expect(program).toMatchObject({ starting: false, failed: true })
  })
})
