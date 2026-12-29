import { describe, expect, it } from "vitest"

import { KeyedLookup } from "./keyed-lookup.ts"

interface IssueInfo {
  readonly number: number
  readonly title: string
  readonly status: string
}

describe("KeyedLookup", () => {
  it("two items with unknown issues cause two calls, not more", () => {
    const issues = new KeyedLookup<IssueInfo>()
    const started: string[] = []
    const pending = new Map<string, (value: IssueInfo | null) => void>()

    const renderTwoItems = () => {
      const first = issues.read("env_local:iss_1", (finish) => {
        started.push("env_local:iss_1")
        pending.set("env_local:iss_1", finish)
      })

      const second = issues.read("env_local:iss_2", (finish) => {
        started.push("env_local:iss_2")
        pending.set("env_local:iss_2", finish)
      })

      return [first, second] as const
    }

    expect(renderTwoItems()).toEqual([
      { loading: true, value: null },
      { loading: true, value: null },
    ])
    expect(started).toEqual(["env_local:iss_1", "env_local:iss_2"])

    expect(renderTwoItems()).toEqual([
      { loading: true, value: null },
      { loading: true, value: null },
    ])
    expect(started).toEqual(["env_local:iss_1", "env_local:iss_2"])

    pending.get("env_local:iss_1")!({ number: 1, title: "Ship checkout", status: "todo" })
    expect(renderTwoItems()).toEqual([
      { loading: false, value: { number: 1, title: "Ship checkout", status: "todo" } },
      { loading: true, value: null },
    ])
    expect(started).toEqual(["env_local:iss_1", "env_local:iss_2"])

    pending.get("env_local:iss_2")!(null)
    expect(renderTwoItems()).toEqual([
      { loading: false, value: { number: 1, title: "Ship checkout", status: "todo" } },
      { loading: false, value: null },
    ])
    expect(renderTwoItems()).toEqual([
      { loading: false, value: { number: 1, title: "Ship checkout", status: "todo" } },
      { loading: false, value: null },
    ])
    expect(started).toEqual(["env_local:iss_1", "env_local:iss_2"])
  })
})
