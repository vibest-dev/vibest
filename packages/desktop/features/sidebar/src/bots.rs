//! The bots, above the projects: what is said to them is about all projects.

use rune::{El, ScrollSpec, Tx, col, el, text};
use rune_kit::Kit;
use vibest_client::store::{Page, STORE};
use vibest_kernel::App;
use vibest_state::focus::is_asking;
use vibest_state::groups::ProjectGroup;
use vibest_ui::parts::{list_line, sidebar_row, sidebar_selected};
use vibest_ui::style::{INLINE_GAP, SIZE_DOT, SIZE_TILE_SM, TEXT_XS, TEXT_XS_MEDIUM};
use vibest_ui::theme::Palette;
use vibest_ui::tile::bot_face;

use super::{PAD, RIM, ROW, ROW_GAP, name};

const MOST_OF_THE_SIDEBAR: f32 = 0.25;

pub fn view(app: &App, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    let bots = app[&STORE].bots();
    let heading = list_line()
        .h(ROW)
        .px(PAD)
        .child(text("Bots").font(TEXT_XS_MEDIUM).color(p.muted_foreground));
    (!bots.is_empty()).then(|| {
        col()
            .key("sidebar-bots")
            .label("Bots")
            .w_full()
            .px(RIM)
            .max_h_frac(MOST_OF_THE_SIDEBAR)
            .gap(ROW_GAP)
            .pb(INLINE_GAP - ROW_GAP)
            .scroll(ScrollSpec::default())
            .child(heading)
            .children(bots.iter().filter_map(|bot| bot_row(app, bot, k)))
    })
}

/// One bot, and at the end whether it needs the person or wrote something that they have not read.
fn bot_row(app: &App, bot: &ProjectGroup, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let session = bot.sessions.first()?;
    let pane = session.key();
    let on = store.bot_pane() == Some(&pane);
    let (end, says) = match is_asking(session) {
        true => (Some(text("Needs you").font(TEXT_XS).color(p.blocked)), ", needs you"),
        false if store.has_written(&pane) => {
            let dot = el().size(SIZE_DOT, SIZE_DOT).radius(SIZE_DOT / 2.0).fill(p.working);
            (Some(dot), ", new message")
        }
        false => (None, ""),
    };
    let line = sidebar_row(&p).focus_selected(on).a11y_selected(on);
    let line = if on { sidebar_selected(line, k) } else { line };
    let page = Page::Bot { row: pane.clone() };
    let line = line
        .key(format!("bot-row-{pane}"))
        .label(format!("{}{says}", bot.name))
        .on_press(move |app: &mut App, _: &mut Tx| app[&STORE].open(page.clone()))
        .child(bot_face(&bot.name, SIZE_TILE_SM))
        .child(name(&bot.name, &p).grow(1.0))
        .children(end);
    Some(line)
}
