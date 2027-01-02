//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/notes.rs at 983752110; changed: Rune's elements and
//! the Markdown of its kit, and the notes are read by crates/client.
//!
//! The panel's Notes: the project's notes.md as formatted text.

use rune::{Cx, El, Tx, col, text};
use rune_kit::KitCx as _;
use vibest_client::notes::Notes;
use vibest_client::prose_files::scope_notes;
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_state::panel_data::{LOADING, NO_PROJECT};
use vibest_ui::markdown_files::{self, Layout};
use vibest_ui::parts::{centred, empty_state, pane_text};
use vibest_ui::prose::{markdown, selectable};
use vibest_ui::style::{SIZE_READ, SPACING_2, SPACING_4, TEXT_SM};
use vibest_ui::theme::Palette;

use crate::{scrolls, unread_tone};

const LOAD_FAILED: &str = "Couldn't load notes";

pub(crate) static NOTES: Slot<Notes> = Slot::new();

pub(crate) fn poll(app: &mut App, _: f64, _: &mut Tx) -> bool {
    let has_news = app[&NOTES].has_news(&app[&STORE]);
    if has_news {
        let mut notes = std::mem::take(&mut app[&NOTES]);
        notes.poll(&app[&STORE]);
        app[&NOTES] = notes;
    }
    has_news
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let Some(data) = app[&STORE].project() else {
        return pane_text(NO_PROJECT, p.muted_foreground);
    };
    let (project_id, notes) = (data.member.project.id(), &app[&NOTES]);
    let has_failed = notes.has_failed();
    let tone = unread_tone(app, &data.member.place.environment_id, &p);
    let words = match notes.of(project_id) {
        Some(words) if !words.trim().is_empty() => words,
        _ if has_failed => return pane_text(LOAD_FAILED, tone),
        None => return pane_text(LOADING, p.muted_foreground),
        Some(_) => {
            return empty_state(
                "No notes yet",
                "What your agents note about this project shows up here.",
                &p,
            );
        }
    };
    let failed = has_failed.then(|| {
        let failed = text(LOAD_FAILED).font(TEXT_SM).color(tone);
        col().px(SPACING_4).child(selectable(failed))
    });
    let [room_w, room_h] = cx.layout_size("notes-room").unwrap_or([760.0, 640.0]);
    let md_key = format!("notes-{project_id}");
    let words = markdown_files::attach(
        app,
        markdown(app, &md_key, words, &k),
        &md_key,
        words,
        scope_notes(&app[&STORE]),
        Layout {
            text_width: (room_w - 2.0 * SPACING_4).clamp(160.0, SIZE_READ),
            pane_height: room_h,
            image_key: format!("notes-img-{project_id}"),
            revision: format!("notes:{project_id}#{}", notes.version()),
            is_live: false,
        },
        &k,
    )
    .build(&k);
    let page = col()
        .label("Notes")
        .px(SPACING_4)
        .pt(SPACING_2)
        .pb(SPACING_4)
        .child(centred(words, SIZE_READ));
    col()
        .key("notes-room")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .children(failed)
        .child(scrolls(app, "notes", page, &k))
}
