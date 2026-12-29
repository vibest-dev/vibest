//! What is next for the open pull request: GitHub does it, or an agent, or it has to wait.

use rune::{El, Tx, col, row, text};
use rune_kit::Kit;
use vibest_client::pulls_page::PullPage;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::finish::{Errand, PullNext, is_followed};
use vibest_ui::dialog::ask_first;
use vibest_ui::parts::{ASKED, pill};
use vibest_ui::prose::selectable;
use vibest_ui::style::{CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::{Target, with_target};

fn go_on(app: &mut App, target: Target) {
    let page = &target.pulls(app).page;
    let Some(next) = page.page().and_then(|page| page.next.clone()) else {
        return;
    };
    match next {
        PullNext::Do(act) => match act.question.clone() {
            Some((question, words)) => ask_first(app, question, words, act.label, move |app: &mut App, _: &mut Tx| {
                with_target(app, target, |page, store| page.act(store, act));
            }),
            None => with_target(app, target, |page, store| page.act(store, act)),
        },
        PullNext::Ask(errand) => ask(app, target, errand),
        PullNext::Wait(_) => {}
    }
}

fn ask(app: &mut App, target: Target, errand: Errand) {
    let project_env = target.project_env(app);
    let project_ref = project_env.as_ref().map(|(project, _)| project);
    let agent = target
        .pulls(app)
        .page
        .worker_in(&app[&STORE], project_ref, &errand)
        .map(|session| session.key());
    app[&STORE].send_errand_in(project_env, agent.as_ref(), errand);
}

/// Has an agent follow the pull request, or says that one does.
fn follow_or_followed(app: &App, target: Target, errand: &Errand, url: &str, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    if is_followed(url, store.snapshot().automations.values().flatten()) {
        return text("Followed until merged")
            .font(TEXT_SM)
            .color(p.muted_foreground)
            .key("pull-followed");
    }
    let is_under_way = store.is_under_way(errand);
    let errand = errand.clone();
    pill(if is_under_way { ASKED } else { errand.label }, false)
        .disabled(is_under_way)
        .on_press(move |app: &mut App| ask(app, target, errand.clone()))
        .build(k)
        .key("pull-follow")
}

/// None for a pull request that is merged or closed.
pub fn line(app: &App, target: Target, page: &PullPage, k: &Kit, p: &Palette) -> Option<El> {
    let button = |label, is_under_way| {
        let button = pill(label, true)
            .disabled(is_under_way)
            .on_press(move |app: &mut App| go_on(app, target));
        button.build(k).key("pull-next")
    };
    let (shown, failed) = match page.next.as_ref()? {
        PullNext::Do(act) if page.is_acting() => (button(act.doing, true), ""),
        PullNext::Do(act) => (button(act.label, false), act.failed),
        PullNext::Ask(errand) if app[&STORE].is_under_way(errand) => (button(ASKED, true), ""),
        PullNext::Ask(errand) => (button(errand.label, false), ""),
        PullNext::Wait(why) => {
            let why = selectable(text(*why).font(TEXT_SM).color(p.muted_foreground));
            (why.key("pull-waits"), "")
        }
    };
    let refused = page.refused.as_ref().map(|why| {
        let words = text(format!("{failed}: {why}"))
            .font(TEXT_XS)
            .color(p.destructive_foreground);
        selectable(words.wrap().w_full()).key("pull-refused")
    });
    let url = page.detail.value.as_ref().map(|detail| detail.url.as_str());
    let follow = page.follow.as_ref().zip(url);
    let follow = follow.map(|(errand, url)| follow_or_followed(app, target, errand, url, k, p));
    let line = col()
        .w_full()
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .child(
            row()
                .w_full()
                .min_h(LIST_ROW_HEIGHT)
                .flex_wrap()
                .center_y()
                .gap(INLINE_GAP)
                .child(shown)
                .children(follow),
        )
        .children(refused);
    Some(line)
}
