import { githubPull, githubRepositories, pullColor, type PullState } from "../../src/github-pull.ts"
import { answers } from "./case.ts"

const link = answers("githubPull", (i: { url: string }) => githubPull(i.url))

const color = answers("pullColor", (i: { state: PullState }) =>
  pullColor({ ansi1: "ansi1", ansi2: "ansi2", ansi5: "ansi5", muted: "muted" }, i.state),
)

const repositories = answers(
  "githubRepositories",
  (i: { repositories: readonly { readonly path: string; readonly identity: string | null }[] }) =>
    githubRepositories(i.repositories),
)

export const pulls = () => [
  link("a link to a pull request opens in the app", { url: "https://github.com/Shop/web/pull/25/files" }),
  link("another link does not", { url: "https://github.com/Shop/web/issues/25" }),
  color("an open pull request is green", { state: "open" }),
  color("a draft is muted", { state: "draft" }),
  color("a merged one is purple", { state: "merged" }),
  color("a closed one is red", { state: "closed" }),
  repositories("only repositories on GitHub have pull requests", {
    repositories: [
      { path: "/repo", identity: "github.com/shop/web" },
      { path: "/lab", identity: "gitlab.com/shop/lab" },
      { path: "/local", identity: null },
    ],
  }),
]
