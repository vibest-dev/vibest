import type { exec } from "herdr"
import { expect, it } from "vitest"

import { commitRefusal } from "./commit.ts"

const place = { path: "/work", on: "mini" }

const refusing = (refused: string) => {
  const asked: string[] = []

  const run: typeof exec = async (_command, args, options) => {
    asked.push(args!.join(" "))
    expect(options).toMatchObject({ cwd: "/work", on: "mini" })

    return args![0] === refused
      ? { code: 1, stdout: "", stderr: "lint: 2 problems\n" }
      : { code: 0, stdout: "", stderr: "" }
  }

  return { asked, run }
}

it("commits what is staged as it is", async () => {
  const { asked, run } = refusing("nothing")

  expect(await commitRefusal(run, place, false, "Cut the film")).toBe(null)
  expect(asked).toEqual(["commit --message=Cut the film"])
})

it("leaves nothing staged when git refuses a commit of everything, and says what git said", async () => {
  const { asked, run } = refusing("commit")

  expect(await commitRefusal(run, place, true, "Cut the film")).toBe("lint: 2 problems")
  expect(asked).toEqual(["add --all", "commit --message=Cut the film", "reset --quiet -- ."])
})
