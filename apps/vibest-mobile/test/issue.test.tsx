import { screen, within } from "@testing-library/react"
import { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"
import { afterEach, describe, expect, it } from "vitest"

import { IssueScreen } from "../src/screens/issue.tsx"
import { closeMounted, open } from "./harness.tsx"

afterEach(closeMounted)

describe("IssueScreen links", () => {
  it("gives each link of an issue the tile for its kind: file, pull request or page", async () => {
    const issueId = `iss_${"9".padStart(12, "0")}DemoDemoDemoDe`
    const now = Date.now()

    const app = open({
      issue: async () => ({
        issue: {
          issueId,
          projectId: DEMO.vibest,
          number: 9,
          title: "Ship checkout",
          status: "in_review",
          sessions: [],
          artifacts: ["artifacts/spec.md", "https://github.com/shop/web/pull/42", "https://example.com/design"],
          createdAt: now,
          updatedAt: now,
        },
        sessions: [],
      }),
    })

    app.show(<IssueScreen environmentId={DEMO_MACHINE} issueId={issueId} projectId={DEMO.vibest} />)

    await screen.findByText("Ship checkout")
    expect(within(screen.getByTestId("issue-link-artifacts/spec.md")).getByTestId("tile-markdown")).toBeTruthy()
    expect(
      within(screen.getByTestId("issue-link-https://github.com/shop/web/pull/42")).getByTestId(
        "tile-pull-request-open",
      ),
    ).toBeTruthy()
    expect(within(screen.getByTestId("issue-link-https://example.com/design")).getByTestId("tile-page")).toBeTruthy()
  })
})
