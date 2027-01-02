import { harnessView } from "@vibest/state/harness-list"
import type { HarnessList, VibestState } from "@vibest/state/vibest-model"

export const NO_AGENT_REMOTE = "No coding agent found"

export const NO_AGENT_INSTALL_LINKS =
  "Install [Claude Code](https://code.claude.com/docs/en/quickstart), [Codex](https://developers.openai.com/codex/cli), [Pi](https://pi.dev), [Grok Build](https://docs.grok.com/build/overview), [Antigravity](https://antigravity.google/docs/cli), [OpenCode](https://opencode.ai/docs), [GitHub Copilot](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli), [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/quickstart/), [Kimi Code](https://moonshotai.github.io/kimi-code/en/guides/getting-started), [Mistral Vibe](https://docs.mistral.ai/vibe/code/cli), [Kilo](https://kilo.ai/docs/code-with-ai/platforms/cli) or [oh-my-pi](https://omp.sh)."

export const noAgentTitleFor = (isMac: boolean): string =>
  isMac ? "No coding agent found on this Mac" : "No coding agent found on this computer"

export const missingHere = (
  state: VibestState,
  harnesses: readonly HarnessList[],
  environmentId: string | null,
): boolean => {
  if (environmentId === null || state.localEnvironmentId !== environmentId) return false

  const view = harnessView(state, harnesses, environmentId)

  return (
    !view.loading &&
    !view.failed &&
    view.harnesses.length > 0 &&
    view.harnesses.every((harness) => harness.availability === "missing")
  )
}
