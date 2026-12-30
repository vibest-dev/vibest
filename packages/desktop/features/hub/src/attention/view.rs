//! The shared Attention view for both `Page::Attention` (all projects, grouped by project) and a project's `Overview`
//! tab (one project, no groups, with `< Overview` back), plus Overview's landing waiting list.

use std::time::Duration;

use rune::{Cx, El, KeyEvent, PointerButton, PointerEvent, ScrollSpec, Transition, Tx, col, row, text};
use rune_kit::{Kit, KitCx as _, popover};
use vibest_client::model::ask_sections;
use vibest_client::store::{PanelMode, STORE};
use vibest_kernel::App;
use vibest_state::focus::Waiting;
use vibest_state::watch::{List, unread_lines};
use vibest_ui::motion;
use vibest_ui::parts::pane;
use vibest_ui::prose::readable;
use vibest_ui::style::{
    BORDER_LINE, LIST_ROW_HEIGHT, LIST_ROW_PADDING, PANE_GAP, PANE_ROUNDED, SIZE_BAR, SPACING_0_5, SPACING_1,
    SPACING_1_5, SPACING_2, SPACING_3, SPACING_4, SPACING_6, TEXT_SM, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;

use super::comments;
use super::head::{list_head, narrow_qbar, question_head};
use super::list::question_row;
use super::question;
use super::stage;
use super::state::{Flyout, Place, waiting_key};
use super::{ATTENTION, REVEAL_WAKE};
use crate::{PAGE_X, empty, unread};

const LIST_W: f32 = 300.0;
const PAIR_MIN: f32 = 860.0;
const BODY_MAX_W: f32 = 680.0;

/// The page Attention (all projects, grouped by project) inside one rounded pane.
pub fn attention_view(app: &App, cx: &mut Cx<App>, bar: El) -> El {
    let k = cx.kit();
    let content = shared_view(app, cx, Place::Page, None, Some(bar), &k);
    pane(&k, content)
}

/// The project's Attention view inside the Overview tab once a waiting row was pressed; None while on Overview's
/// landing page.
pub fn project_attention_view(app: &App, cx: &mut Cx<App>) -> Option<El> {
    let project = app[&STORE].group()?.key.clone();
    let place = Place::Overview(project);
    let inside = app[&ATTENTION].scopes.get(&place).is_some_and(|scope| scope.inside);
    if !inside {
        return None;
    }
    let k = cx.kit();
    Some(shared_view(app, cx, place, Some("Overview"), None, &k))
}

/// Overview's landing waiting list ("N waiting for you" + rows); pressing a row opens the project's Attention view in
/// the same Overview tab.
pub fn overview_section(app: &App, cx: &Cx<App>) -> Option<El> {
    let store = &app[&STORE];
    let project = store.group()?.key.clone();
    let place = Place::Overview(project);
    let (listed, _) = app[&ATTENTION].listed(&place, store);
    if listed.is_empty() {
        return None;
    }
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let heading = row()
        .key("overview-needs-you")
        .h(LIST_ROW_HEIGHT)
        .px(LIST_ROW_PADDING)
        .center_y()
        .child(
            text(format!("{} waiting for you", listed.len()))
                .font(TEXT_XS_MEDIUM)
                .color(p.blocked),
        );
    let rows = listed.iter().map(|waiting| {
        let key = waiting_key(waiting);
        let target_place = place.clone();
        let row_el = question_row(
            app,
            waiting,
            false,
            move |app: &mut App| super::enter_question(app, target_place.clone(), key.clone()),
            &k,
        );
        let recovery = match waiting {
            Waiting::Agent { session, .. } => vibest_ui::recovery::recovery(session, app[&STORE].at_reset(session), &k)
                .map(|rec| {
                    col()
                        .w_full()
                        .px(LIST_ROW_PADDING)
                        .pt(SPACING_1)
                        .pb(SPACING_2)
                        .child(rec)
                }),
            Waiting::Item(_) => None,
        };
        match recovery {
            Some(rec) => col().w_full().child(row_el).child(rec),
            None => row_el,
        }
    });
    Some(col().w_full().gap(SPACING_0_5).child(heading).children(rows))
}

fn estimated_width(app: &App, cx: &Cx<App>, place: &Place, view_key: &str) -> f32 {
    if let Some([w, _]) = cx.layout_size(view_key) {
        return w;
    }
    let store = &app[&STORE];
    let window_w = cx.window_size().0;
    let sidebar = if store.sidebar_open() {
        store.sidebar_width() + PANE_GAP
    } else {
        0.0
    };
    let available = (window_w - sidebar - 2.0 * PANE_GAP).max(320.0);
    match place {
        Place::Page => available,
        Place::Overview(_) => match store.panel_mode() {
            PanelMode::Panel => available,
            _ => (available * (1.0 - store.main_share().0)).max(320.0),
        },
    }
}

fn shared_view(
    app: &App,
    cx: &mut Cx<App>,
    place: Place,
    from: Option<&'static str>,
    page_bar: Option<El>,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let is_page = place == Place::Page;
    let view_key = if is_page {
        "attention-view"
    } else {
        "overview-attention-view"
    };
    let view_w = estimated_width(app, cx, &place, view_key);
    let view_h = cx.layout_size(view_key).map_or(720.0, |[_, h]| h);
    let is_pair = view_w >= PAIR_MIN;

    let (listed, shown) = app[&ATTENTION].listed(&place, store);
    let unread_els = if is_page {
        unread(unread_lines(&store.snapshot().state, &List::Attention), &p)
    } else {
        vec![]
    };

    let Some(waiting) = shown else {
        let head = list_head(store, &place, from, page_bar, &p);
        let empty_el = if is_page {
            empty(app, &List::Attention, ("Nothing needs you right now.", ""), &p)
        } else {
            col().w_full().padding(SPACING_6).items_center().child(
                text("Nothing needs you right now.")
                    .font(TEXT_SM)
                    .color(p.muted_foreground),
            )
        };
        return col()
            .key(view_key)
            .w_full()
            .h_full()
            .min_w(0.0)
            .min_h(0.0)
            .child(head)
            .children(unread_els.into_iter().map(|line| line.px(PAGE_X)))
            .child(col().w_full().grow(1.0).justify_center().child(empty_el));
    };

    let selected_key = waiting_key(&waiting);
    let scope = app[&ATTENTION].scopes.get(&place);
    let flyout = scope.map_or(Flyout::Closed, |s| s.flyout);
    let comments_open = scope.is_some_and(|s| s.comments_list_open);
    let open = scope.and_then(|s| s.open.as_ref());
    let index = listed.iter().position(|w| waiting_key(w) == selected_key).unwrap_or(0);

    let list_contents = |flyout_max_h: Option<f32>| {
        let close_flyout = flyout_max_h.is_some();
        let body = if is_page {
            let sections = ask_sections(&listed);
            let groups = sections.iter().map(|section| {
                let heading = row().h(LIST_ROW_HEIGHT).px(SPACING_2).center_y().child(
                    text(&section.group.label)
                        .font(TEXT_XS_MEDIUM)
                        .color(p.muted_foreground),
                );
                let rows = section.asks.iter().map(|each| {
                    let key = waiting_key(each);
                    let active = key == selected_key;
                    let target_place = place.clone();
                    question_row(
                        app,
                        each,
                        active,
                        move |app: &mut App| super::pick_question(app, target_place.clone(), key.clone(), close_flyout),
                        k,
                    )
                });
                col().w_full().gap(SPACING_0_5).child(heading).children(rows)
            });
            col().w_full().gap(SPACING_3).children(groups)
        } else {
            let rows = listed.iter().map(|each| {
                let key = waiting_key(each);
                let active = key == selected_key;
                let target_place = place.clone();
                question_row(
                    app,
                    each,
                    active,
                    move |app: &mut App| super::pick_question(app, target_place.clone(), key.clone(), close_flyout),
                    k,
                )
            });
            col().w_full().gap(SPACING_0_5).children(rows)
        };
        let scroll = match flyout_max_h {
            Some(max_h) => col()
                .key("attention-flyout-list")
                .w_full()
                .max_h(max_h)
                .px(SPACING_2)
                .pb(SPACING_2)
                .child(body)
                .scroll(ScrollSpec { stick_bottom: false }),
            None => col()
                .key("attention-list")
                .w_full()
                .grow(1.0)
                .shrink()
                .min_h(0.0)
                .px(SPACING_2)
                .pb(SPACING_4)
                .child(body)
                .scroll(ScrollSpec { stick_bottom: false }),
        };
        k.scroll_bar(scroll)
    };

    let (left_pane, qbar, flyout_el, narrow_unread) = if is_pair {
        let head = list_head(store, &place, from, page_bar, &p);
        let left = col()
            .key("attention-sidebar-list")
            .w(LIST_W)
            .h_full()
            .min_h(0.0)
            .border_sides([0.0, BORDER_LINE, 0.0, 0.0], p.border)
            .child(head)
            .children(unread_els.into_iter().map(|line| line.px(SPACING_3)))
            .child(list_contents(None));
        (Some(left), None, None, None)
    } else {
        let bar = narrow_qbar(
            app,
            &place,
            from,
            page_bar,
            &waiting,
            index,
            listed.len(),
            flyout,
            k,
            &p,
        );
        let fly = flyout.is_open().then(|| {
            let max_h = (view_h - SIZE_BAR - SPACING_1_5).max(120.0);
            let hover_place = place.clone();
            let way = match cx.is_reduced_motion() {
                true => Transition::none(),
                false => motion::from_left(),
            };
            popover::raised(
                k,
                col()
                    .w(LIST_W)
                    .pt(SPACING_2)
                    .clip_rounded(PANE_ROUNDED)
                    .child(list_contents(Some(max_h))),
                PANE_ROUNDED,
            )
            .key("attention-flyout")
            .pin(Some(SPACING_1_5), Some(SIZE_BAR), None, None)
            .paint_order(3)
            .transition(way)
            .hit()
            .on_hover_change(move |app: &mut App, inside: bool, tx: &mut Tx| {
                super::flyout_hover(app, &hover_place, false, inside, tx);
            })
        });
        let unread_bar = (!unread_els.is_empty()).then(|| col().w_full().px(SPACING_4).children(unread_els));
        (None, Some(bar), fly, unread_bar)
    };

    let head = question_head(app, &place, &waiting, is_pair, is_page, open, comments_open, k, &p);
    let closed_comments_pop = (open.is_none() && comments_open)
        .then(|| {
            comments::list_popover(
                app,
                &place,
                &selected_key,
                view_w - 2.0 * SPACING_4,
                view_h * 0.5,
                k,
                &p,
            )
        })
        .flatten()
        .map(|list| {
            let head_h = cx
                .layout_size("attention-head")
                .map_or(SIZE_BAR + SPACING_6, |[_, h]| h);
            let top = if is_pair { head_h } else { SIZE_BAR + head_h };
            list.pin(None, Some(top), Some(SPACING_4), None).paint_order(4)
        });
    let content_area = match open {
        Some(open) => stage::stage_view(app, cx, &place, &waiting, open, k),
        None => {
            let mount_place = place.clone();
            let words = readable(
                col()
                    .key(format!("question-body-{}", selected_key.1))
                    .w_full()
                    .max_w(BODY_MAX_W)
                    .px(SPACING_4)
                    .pt(SPACING_2)
                    .pb(SPACING_6)
                    .on_mount(move |app: &mut App, tx: &mut Tx| {
                        if let Some(reveal) = app[&ATTENTION]
                            .scopes
                            .get_mut(&mount_place)
                            .and_then(|s| s.reveal_link.as_mut())
                        {
                            reveal.mounted = true;
                            tx.wake_after_key(REVEAL_WAKE, Duration::ZERO);
                        }
                    })
                    .child(question::body_view(app, cx, &place, &waiting, k)),
            );
            let body_owner = format!("attention:{}", selected_key.0);
            let body_key = format!("attention-body-{}", selected_key.1);
            let scroll = col()
                .role("region")
                .label("Question")
                .w_full()
                .grow(1.0)
                .shrink()
                .min_h(0.0)
                .child(words)
                .scroll(ScrollSpec { stick_bottom: false });
            k.scroll_bar(vibest_ui::reading::remember(scroll, body_owner.as_str(), &body_key))
        }
    };

    let right = col()
        .key("attention-question")
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .h_full()
        .min_h(0.0)
        .children(qbar)
        .children(narrow_unread)
        .child(head)
        .child(content_area);
    let right = match app[&ATTENTION].is_holding() {
        true => right.inert(),
        false => right,
    };

    let key_place = place.clone();
    let click_place = place.clone();
    let view_row = row()
        .key(view_key)
        .w_full()
        .h_full()
        .min_w(0.0)
        .min_h(0.0)
        .clip_soft(0.0)
        .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            super::on_key_preview(app, &key_place, event, tx)
        })
        .children(left_pane)
        .child(right)
        .children(flyout_el)
        .children(closed_comments_pop);

    if flyout.is_open() || comments_open {
        let fly_rect = cx.window_layout("attention-flyout");
        let btn_rect = cx.window_layout("attention-list-toggle");
        let cmt_rect = cx.window_layout("attention-comments-list");
        let cmt_btn = cx.window_layout("attention-card-comments");
        view_row.on_any_press(move |app: &mut App, _: PointerButton, at: PointerEvent, _: &mut Tx| {
            let inside = |rect: Option<[f32; 4]>| {
                rect.is_some_and(|[x, y, w, h]| {
                    at.window_x >= x && at.window_x <= x + w && at.window_y >= y && at.window_y <= y + h
                })
            };
            if flyout.is_open() && !inside(fly_rect) && !inside(btn_rect) {
                super::close_flyout(app, &click_place);
            }
            if comments_open && !inside(cmt_rect) && !inside(cmt_btn) {
                super::close_comments_list(app, &click_place);
            }
        })
    } else {
        view_row
    }
}
