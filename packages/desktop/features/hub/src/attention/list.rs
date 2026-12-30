//! Shared metadata and dismiss/resolve actions for waiting rows on both the page Attention and a project's Overview.

use rune::{El, Icon, icon, row};
use rune_kit::Kit;
use vibest_client::model::asker;
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::{Session, is_disconnected};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::parts::inline_icon_button;
use vibest_ui::style::{SIZE_ICON, SIZE_TILE_SM};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use super::{ATTENTION, Known, agent, asks_form, is_closed, resolve, sending, waiting_key};

pub(super) const AGE_WIDTH: f32 = 28.0;

pub(super) struct RowInfo<'a> {
    pub key: AskKey,
    pub summary: String,
    pub asker: Option<&'a Session>,
    pub project_id: Option<String>,
    pub has_form: bool,
    pub is_named: bool,
    pub is_away: bool,
    pub is_closed: bool,
}

impl RowInfo<'_> {
    pub(super) fn label(&self) -> &str {
        if self.summary.is_empty() {
            "Attention"
        } else {
            &self.summary
        }
    }

    pub(super) fn status(&self) -> Option<&'static str> {
        if self.is_away {
            Some("disconnected")
        } else if self.is_closed {
            Some("closed elsewhere")
        } else {
            None
        }
    }

    pub(super) fn lead(&self, k: &Kit) -> El {
        match self.asker {
            Some(session) => tile(row_of(&session.session.harness), SIZE_TILE_SM, None, k),
            None => row()
                .w(SIZE_TILE_SM)
                .center()
                .child(icon(&icons::ATTENTION, SIZE_ICON).color(k.ext::<Palette>().warning)),
        }
    }
}

pub(super) fn row_info<'a>(app: &'a App, waiting: &'a Waiting<'a, 'a>) -> RowInfo<'a> {
    let state = &app[&STORE].snapshot().state;
    let key = waiting_key(waiting);
    let on = key.0.as_str();
    let is_away = is_disconnected(state, on);
    let is_closed = is_closed(app, &key);
    let (summary, asker, project_id, has_form, is_named) = match waiting {
        Waiting::Item(OpenAsk { ask, group }) => {
            let info = ask.info;
            (
                one_line(info.summary.as_str()),
                asker(group, info, on),
                Some(info.project_id.to_string()),
                asks_form(info),
                false,
            )
        }
        Waiting::Agent { session, .. } => {
            let asked = agent::asked_by_agent(app, session);
            let before = app[&ATTENTION].known.get(&key).and_then(Known::asked);
            let full = before.map_or(asked.line, str::to_owned);
            (
                one_line(&full),
                Some(*session),
                None,
                false,
                asked.names_agent && before.is_none(),
            )
        }
    };
    RowInfo {
        key,
        summary,
        asker,
        project_id,
        has_form,
        is_named,
        is_away,
        is_closed,
    }
}

fn resolve_action(has_form: bool) -> (&'static Icon, &'static str) {
    match has_form {
        true => (&icons::X, "Dismiss"),
        false => (&icons::CHECK, "Resolve"),
    }
}

/// Dismisses or resolves an open attention item. An agent waits until it is answered in its terminal.
pub(super) fn resolve_button(app: &App, info: &RowInfo<'_>, always_visible: bool, k: &Kit) -> Option<El> {
    let project_id = info
        .project_id
        .as_ref()
        .filter(|_| !info.is_away && !info.is_closed && !sending(app, &info.key))?
        .clone();
    let key = info.key.clone();
    let name = format!("resolve-{}", key.1);
    let (glyph, label) = resolve_action(info.has_form);
    let btn = inline_icon_button(glyph, label, false)
        .on_press(move |app: &mut App| resolve(app, &key, &project_id, None))
        .build(k)
        .key(name);
    Some(match always_visible {
        true => btn,
        false => motion::at_once(btn.group_opacity(0.0, 1.0)),
    })
}
