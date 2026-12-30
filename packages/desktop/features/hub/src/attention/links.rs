//! Markdown links in Attention: soft chips with an icon chosen from the link address, opening files, pull requests and
//! issues in place and web addresses in the browser.

use rune::{El, Icon, PillStyle, Tx};
use rune_kit::Kit;
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_state::attention_links::{AttentionLink, AttentionLinkKind, attention_link, attention_links, plain_preview};
use vibest_state::focus::Waiting;
use vibest_ui::icons;
use vibest_ui::prose::{self, markdown};
use vibest_ui::style::{RADIUS_SM, SPACING_0_5, SPACING_1_5};
use vibest_ui::theme::Palette;

use super::state::{Place, waiting_key};
use super::{ATTENTION, agent};
use crate::form::Form;

pub(crate) fn kind_icon(kind: AttentionLinkKind) -> &'static Icon {
    match kind {
        AttentionLinkKind::Page | AttentionLinkKind::Web => &icons::GLOBE,
        AttentionLinkKind::Picture => &icons::IMAGE,
        AttentionLinkKind::Document => &icons::FILE_TEXT,
        AttentionLinkKind::Pull => &icons::PULL_REQUEST,
        AttentionLinkKind::Issue => &icons::CIRCLE_CHECK,
    }
}

/// Renders Markdown for an Attention question, styling links as soft chips with an icon for what opens.
pub(crate) fn attention_markdown(app: &App, name: &str, words: &str, place: &Place, ask: &AskKey, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let bg = p.selected;
    let fg = p.foreground;
    let place = place.clone();
    let ask = ask.clone();
    markdown(app, name, words, k)
        .link_pill(move |url| {
            let link = attention_link(url)?;
            let style = PillStyle::new()
                .bg(bg)
                .fg(fg)
                .icon(kind_icon(link.kind))
                .radius(RADIUS_SM)
                .pad_x(SPACING_1_5)
                .margin_x(SPACING_0_5);
            Some((style, None))
        })
        .link_pill_key(k.dark)
        .on_link_tx(move |app, url, tx| open_href(app, &place, &ask, url, tx))
        .build(k)
}

fn open_href(app: &mut App, place: &Place, ask: &AskKey, url: &str, tx: &mut Tx) {
    let Some(link) = attention_link(url) else {
        if url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:") {
            prose::open_url(app, url, tx);
        }
        return;
    };
    if link.kind == AttentionLinkKind::Web {
        prose::open_url(app, &link.target, tx);
        return;
    }
    super::visit_link(app, place, ask, link);
}

/// Raw Markdown texts belonging to a question, in the order they appear.
pub(crate) fn question_texts(app: &App, waiting: &Waiting) -> Vec<String> {
    let key = waiting_key(waiting);
    match waiting {
        Waiting::Item(ask) => match app[&ATTENTION].forms.get(&key) {
            Some(Form::Filled(filled)) => filled.drawn_texts(app, &key),
            _ => vec![ask.ask.info.summary.to_string()],
        },
        Waiting::Agent { session, .. } => {
            let asked = agent::asked_by_agent(app, session);
            asked.more.into_iter().collect()
        }
    }
}

/// Links in the question that open in place in this release (everything except web addresses), in order and
/// deduplicated.
pub(crate) fn in_place_links(app: &App, waiting: &Waiting) -> Vec<AttentionLink> {
    let texts = question_texts(app, waiting);
    attention_links(texts.iter().map(String::as_str))
        .into_iter()
        .filter(|link| link.kind != AttentionLinkKind::Web)
        .collect()
}

/// First plain words of the question's body text, shown in the folded floating card bar.
pub(crate) fn first_words(app: &App, waiting: &Waiting) -> String {
    let key = waiting_key(waiting);
    match waiting {
        Waiting::Item(ask) => {
            let texts = question_texts(app, waiting);
            let first = texts.iter().map(|t| plain_preview(t, 200)).find(|t| !t.is_empty());
            first.unwrap_or_else(|| one_line(ask.ask.info.summary.as_str()))
        }
        Waiting::Agent { session, .. } => {
            let asked = agent::asked_by_agent(app, session);
            let before = app[&ATTENTION].known.get(&key).and_then(|k| k.asked());
            one_line(before.unwrap_or(asked.line.as_str()))
        }
    }
}

/// Display name for a link: enriches known pull requests with their title (`#218 New token format`).
pub(crate) fn display_name(app: &App, link: &AttentionLink) -> String {
    if link.kind == AttentionLinkKind::Pull
        && let (Some(repo), Some(number)) = (&link.repository, link.number)
        && let Some(row) = app[&ATTENTION]
            .pulls(app)
            .iter()
            .find(|r| r.number == number && r.repository.eq_ignore_ascii_case(repo))
    {
        return format!("#{number} {}", row.title);
    }
    if link.kind == AttentionLinkKind::Issue && link.number.is_none() {
        let snapshot = app[&STORE].snapshot();
        let found = snapshot
            .state
            .issues
            .iter()
            .map(|u| &u.issue)
            .chain(snapshot.issues.values().flat_map(|by_proj| by_proj.values().flatten()))
            .find(|issue| issue.issue_id.as_str() == link.target);
        if let Some(issue) = found {
            return format!("I-{}", issue.number);
        }
    }
    link.name.clone()
}

trait FormTexts {
    fn drawn_texts(&self, app: &App, key: &AskKey) -> Vec<String>;
}

impl FormTexts for crate::form::Filled {
    fn drawn_texts(&self, app: &App, key: &AskKey) -> Vec<String> {
        app[&ATTENTION].forms.get(key).map(Form::raw_texts).unwrap_or_default()
    }
}
