//! What is shown when no coding agent is installed on this Mac: the message and clickable install pages for each
//! supported coding agent.

use rune::{El, col, text};
use rune_kit::{Kit, Markdown};
use vibest_state::Watched;
use vibest_state::harness::{Availability, harness_view};
use vibest_ui::style::{INLINE_GAP_TIGHT, TEXT_SM, TEXT_SM_MEDIUM, markdown_look};
use vibest_ui::theme::Palette;

pub const TITLE: &str = "No coding agent found on this Mac";

const INSTALL_LINKS: &str = "Install [Claude Code](https://code.claude.com/docs/en/quickstart), \
[Codex](https://developers.openai.com/codex/cli), \
[Pi](https://pi.dev), \
[Grok Build](https://docs.grok.com/build/overview), \
[Antigravity](https://antigravity.google/docs/cli), \
[OpenCode](https://opencode.ai/docs), \
[GitHub Copilot](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli), \
[Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/quickstart/), \
[Kimi Code](https://moonshotai.github.io/kimi-code/en/guides/getting-started), \
[Mistral Vibe](https://docs.mistral.ai/vibe/code/cli), \
[Kilo](https://kilo.ai/docs/code-with-ai/platforms/cli) or \
[oh-my-pi](https://omp.sh).";

/// Whether the local Mac has loaded its harness list and none of the coding agents are installed.
pub fn missing_here(state: &Watched, environment_id: &str) -> bool {
    if state.local_environment_id.as_deref() != Some(environment_id) {
        return false;
    }
    let view = harness_view(state, environment_id);
    !view.loading
        && !view.failed
        && !view.harnesses.is_empty()
        && view
            .harnesses
            .iter()
            .all(|harness| harness.availability == Availability::Missing)
}

/// The heading and install-page links shown when no coding agent is installed on this Mac.
pub fn notice(key: &'static str, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let style = markdown_look(k).text(p.muted_foreground).body_font(TEXT_SM);
    let links = Markdown::new(INSTALL_LINKS)
        .key(format!("{key}-links"))
        .style(style)
        .link_help(|url| (!url.is_empty()).then(|| url.to_owned()))
        .link_help_key(())
        .on_link_tx(vibest_ui::prose::open_url)
        .build(k);
    col()
        .key(key)
        .w_full()
        .gap(INLINE_GAP_TIGHT)
        .child(text(TITLE).font(TEXT_SM_MEDIUM).color(p.foreground).wrap().w_full())
        .child(links)
}
