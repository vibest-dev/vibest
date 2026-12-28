//! What is shown when no coding agent is installed on this Mac: the message and clickable install pages for each
//! supported coding agent.

use rune::{El, TextStyle, Tx, col, text};
use rune_kit::{Kit, Markdown};
use vibest_kernel::App;
use vibest_state::Watched;
use vibest_state::harness::{Availability, harness_view};
use vibest_ui::style::{INLINE_GAP_TIGHT, markdown_look};
use vibest_ui::theme::Palette;

pub const TITLE: &str = "No coding agent found on this Mac";

const INSTALL_LINKS: &str = "Install [Claude Code](https://code.claude.com/docs/en/quickstart), \
[Pi](https://pi.dev), \
[Grok Build](https://docs.grok.com/build/overview), \
[Antigravity](https://antigravity.google/docs/cli) or \
[OpenCode](https://opencode.ai/docs).";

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
pub fn notice(key: &'static str, title_font: TextStyle, body_font: TextStyle, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let style = markdown_look(k).text(p.muted_foreground).body_font(body_font);
    let links = Markdown::new(INSTALL_LINKS)
        .key(format!("{key}-links"))
        .style(style)
        .on_link_tx(|_: &mut App, url: &str, tx: &mut Tx| drop(tx.open_url(url)))
        .build(k);
    col()
        .key(key)
        .w_full()
        .gap(INLINE_GAP_TIGHT)
        .child(text(TITLE).font(title_font).color(p.foreground).wrap().w_full())
        .child(links)
}
