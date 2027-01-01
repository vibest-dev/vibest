//! Markdown links in Attention: true icon tiles with medium-weight monochrome text (shared with all other Markdown
//! surfaces), opening files, web addresses, pull requests and issues in place (and Command-clicked web addresses in
//! the browser).

use rune::{El, Tx};
use rune_kit::Kit;
use vibest_client::prose_files::scope_attention;
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::attention_links::{
    AttentionLink, AttentionLinkAction, AttentionLinkKind, attention_link_action, attention_links, raw_link_href,
};
use vibest_state::focus::Waiting;
use vibest_state::markdown_files::Scope;
use vibest_ui::markdown_files;
pub(crate) use vibest_ui::parts::link_icon as kind_icon;
use vibest_ui::prose::{self, markdown};
use vibest_ui::style::{TEXT_XS, markdown_look};
use vibest_ui::theme::Palette;

use super::state::{OpenTarget, Place, ReturnLink, context_of, waiting_key};
use super::{ATTENTION, agent};
use crate::form::Form;

/// Renders Markdown for an Attention question (or a small muted caption when `caption` is true) using the shared
/// link-icon pipeline while routing presses in place inside Attention.
pub(crate) fn attention_markdown(
    app: &App,
    name: &str,
    words: &str,
    caption: bool,
    place: &Place,
    ask: &AskKey,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let place = place.clone();
    let ask = ask.clone();
    let mut drawn = markdown(app, name, words, k).windowed(false);
    if caption {
        let mut style = markdown_look(k)
            .body_font(TEXT_XS)
            .text(p.muted_foreground)
            .heading_color(p.muted_foreground);
        style = (1..=6).fold(style, |style, level| style.heading_font(level, TEXT_XS));
        drawn = drawn.style(style);
    }
    let md_key = name.to_owned();
    let asked = ask.clone();
    let scope = still_scope(app, &ask);
    let sessions = if words.contains("ses_") {
        app[&STORE].known_session_harnesses(Some(&ask.0))
    } else {
        std::collections::HashMap::new()
    };
    let press_key = (place.clone(), ask.clone(), md_key.clone());
    let revision = format!("att:{}:{}", ask.0, ask.1);
    markdown_files::attach_attention(
        app,
        drawn,
        words,
        &revision,
        caption,
        ask.clone(),
        scope,
        move |app| still_scope(app, &asked),
        sessions,
        press_key,
        move |app, url, tx| open_href(app, &place, &ask, &md_key, url, tx),
        k,
    )
    .build(k)
}

/// Where the links of a question's words lead, for their stills and file checks.
fn still_scope(app: &App, ask: &AskKey) -> Scope {
    let store = &app[&STORE];
    let waiting = store.waiting().into_iter().find(|waiting| waiting_key(waiting) == *ask);
    waiting.map_or_else(Scope::default, |waiting| {
        let (environment, project, session) = context_of(&waiting);
        scope_attention(store, environment, project, session)
    })
}

fn open_href(app: &mut App, place: &Place, ask: &AskKey, md_key: &str, url: &str, tx: &mut Tx) {
    let cmd_held = tx.mods().logo || tx.mods().cmd;
    let link = match attention_link_action(url, cmd_held) {
        AttentionLinkAction::InPlace(link) => link,
        AttentionLinkAction::OpenSession(session_id) => {
            app[&STORE].open_linked_session(Some(&ask.0), &session_id);
            return;
        }
        AttentionLinkAction::Browser(target) => {
            prose::open_url(app, &target, tx);
            return;
        }
        AttentionLinkAction::Ignore => return,
    };
    let from_question = app[&ATTENTION].scopes.get(place).is_none_or(|s| s.open.is_none());
    let block_path = (from_question && tx.by_keys())
        .then(|| tx.focused_path().map(str::to_owned))
        .flatten();
    let needs_pick = from_question && block_path.is_none();
    let return_to = ReturnLink {
        scope: md_key.to_owned(),
        key: url.to_owned(),
        block_path,
    };
    super::open_target(app, place, ask, OpenTarget::Link(link), Some(return_to));
    if needs_pick && let Some([x, y, w, h]) = tx.link_rect() {
        let pick_place = place.clone();
        tx.text_at_in(md_key, x + w * 0.5, y + h * 0.5, true, move |app: &mut App, hit, tx| {
            if let Some(hit) = hit
                && let Some(ret) = app[&ATTENTION]
                    .scopes
                    .get_mut(&pick_place)
                    .and_then(|s| s.open.as_mut())
                    .and_then(|o| o.return_to.as_mut())
            {
                ret.block_path = Some(hit.path().to_owned());
            }
            tx.live_only();
        });
    }
}

/// First matching link or issue chip in the question for `target`, used only when an open thing was chosen via the
/// thumbnail switcher, comment list, or arrow keys rather than by pressing a specific link in the question.
pub(crate) fn fallback_return_link(
    app: &App,
    waiting: &Waiting,
    target: &OpenTarget,
    among_link: Option<&AttentionLink>,
) -> ReturnLink {
    let key = match (target, among_link) {
        (OpenTarget::Issue(_), _) => "attention-issue-link".into(),
        (OpenTarget::Link(link), _) | (OpenTarget::File(_) | OpenTarget::Web(_), Some(link)) => {
            let texts = question_texts(app, waiting);
            raw_link_href(texts.iter().map(String::as_str), link).unwrap_or_else(|| link.target.clone())
        }
        (OpenTarget::File(_) | OpenTarget::Web(_), None) => "attention-card-comments".into(),
    };
    ReturnLink::key("attention-question", key)
}

/// Raw Markdown texts belonging to a question, in the order they appear.
pub(crate) fn question_texts(app: &App, waiting: &Waiting) -> Vec<String> {
    let key = waiting_key(waiting);
    match waiting {
        Waiting::Item(ask) => match app[&ATTENTION].forms.get(&key) {
            Some(form @ Form::Filled(_)) => form.raw_texts(),
            _ => vec![ask.ask.info.summary.to_string()],
        },
        Waiting::Agent { session, .. } => {
            let asked = agent::asked_by_agent(app, session);
            asked.more.into_iter().collect()
        }
    }
}

/// Links in the question that open in place (files, web addresses, pull requests, and issues), in order and
/// deduplicated.
pub(crate) fn in_place_links(app: &App, waiting: &Waiting) -> Vec<AttentionLink> {
    let texts = question_texts(app, waiting);
    attention_links(texts.iter().map(String::as_str))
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
