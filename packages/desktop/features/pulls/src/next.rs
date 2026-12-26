//! What is next for the open pull request: GitHub does it, or an agent, or it has to wait.

use rune::{El, Tx, col, row, text};
use rune_kit::Kit;
use vibest_client::pulls_page::PullPage;
use vibest_client::store::{STORE, pane_of};
use vibest_kernel::App;
use vibest_state::finish::PullNext;
use vibest_state::model::ThemeColor;
use vibest_ui::dialog::confirm;
use vibest_ui::parts::{ASKED, pill, themed};
use vibest_ui::style::{BODY, CONTROL_INSET_X, INLINE_GAP_TIGHT, META};
use vibest_ui::theme::Palette;

use crate::{PULLS, PageId, ROW, with_page};

fn go_on(app: &mut App, id: PageId) {
    let (page, store) = (&app[&PULLS][id].page, &app[&STORE]);
    let Some(next) = page.page().and_then(|page| page.next.clone()) else {
        return;
    };
    match next {
        PullNext::Do(act) => match act.question.clone() {
            Some((question, words)) => confirm(app, question, words, act.label, move |app: &mut App, _: &mut Tx| {
                with_page(app, id, |page, store| page.act(store, act));
            }),
            None => with_page(app, id, |page, store| page.act(store, act)),
        },
        PullNext::Ask(errand) => {
            let agent = page.worker(store).map(pane_of);
            app[&STORE].send_errand(agent.as_deref(), errand);
        }
        PullNext::Wait(_) => {}
    }
}

/// None for a pull request that is merged or closed.
pub fn line(app: &App, id: PageId, page: &PullPage, k: &Kit, p: &Palette) -> Option<El> {
    let button = |label, is_under_way| {
        let button = pill(label, true)
            .disabled(is_under_way)
            .on_press(move |app: &mut App| go_on(app, id));
        button.build(k).key("pull-next")
    };
    let (shown, failed) = match page.next.as_ref()? {
        PullNext::Do(act) if page.is_acting() => (button(act.doing, true), ""),
        PullNext::Do(act) => (button(act.label, false), act.failed),
        PullNext::Ask(errand) if app[&STORE].is_under_way(errand) => (button(ASKED, true), ""),
        PullNext::Ask(errand) => (button(errand.label, false), ""),
        PullNext::Wait(why) => (text(*why).font(BODY).color(p.muted).key("pull-waits"), ""),
    };
    let refused = page.refused.as_ref().map(|why| {
        let words = text(format!("{failed}: {why}"))
            .font(META)
            .color(themed(ThemeColor::Ansi1, p));
        words.wrap().w_full().key("pull-refused")
    });
    let line = col()
        .w_full()
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .child(row().h(ROW).center_y().child(shown))
        .children(refused);
    Some(line)
}
