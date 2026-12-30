//! The shared Attention view for both `Page::Attention` (all projects, grouped by project) and a project's `Overview`
//! tab (one project, no groups, with `< Overview` back), plus Overview's landing waiting list.

use rune::{Cx, El, KeyEvent, PointerButton, PointerEvent, ScrollSpec, Transition, Tx, col, icon, row, spacer, text};
use rune_kit::{ControlSize, Kit, KitCx as _, popover};
use vibest_client::live::now;
use vibest_client::model::{ask_sections, issue_of};
use vibest_client::store::{PanelMode, STORE, Store};
use vibest_kernel::App;
use vibest_state::attention_links::AttentionLinkKind;
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::{HERE_WITHIN, environment_place, relative_time};
use vibest_state::panel_tabs::IssueRef;
use vibest_state::watch::{List, unread_lines};
use vibest_ui::changed::pull_color;
use vibest_ui::icons;
use vibest_ui::motion;
use vibest_ui::parts::{icon_button, pane, status_icon};
use vibest_ui::prose::{self, readable, selectable};
use vibest_ui::style::{
    BORDER_LINE, BUTTON_ICON_XS_SIZE, BUTTON_SM_HEIGHT, BUTTON_XS_HEIGHT, BUTTON_XS_PADDING, BUTTON_XS_ROUNDED,
    LIST_ROW_HEIGHT, LIST_ROW_PADDING, PANE_GAP, PANE_ROUNDED, RADIUS_SM, SIZE_BAR, SIZE_ICON, SIZE_ICON_SM,
    SPACING_0_5, SPACING_1, SPACING_1_5, SPACING_2, SPACING_3, SPACING_4, SPACING_6, TEXT_BASE_SEMIBOLD, TEXT_SM,
    TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;

use super::links::{display_name, kind_icon};
use super::list::{RowInfo, question_row, row_info};
use super::question;
use super::stage;
use super::state::{Flyout, OpenTarget, OpenThing, Place, context_of, resolve_issue_ref, waiting_key};
use super::{ATTENTION, TITLE, agent, resolve, sending};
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

    let head = question_head(app, &place, &waiting, is_pair, is_page, open, k, &p);
    let content_area = match open {
        Some(open) => stage::stage_view(app, cx, &place, &waiting, open, k),
        None => {
            let words = readable(
                col()
                    .key(format!("question-body-{}", selected_key.1))
                    .w_full()
                    .max_w(BODY_MAX_W)
                    .px(SPACING_4)
                    .pt(SPACING_2)
                    .pb(SPACING_6)
                    .child(question::body_view(app, cx, &place, &waiting, k)),
            );
            let scroll = col()
                .key("attention-body")
                .role("region")
                .label("Question")
                .w_full()
                .grow(1.0)
                .shrink()
                .min_h(0.0)
                .child(words)
                .scroll(ScrollSpec { stick_bottom: false });
            k.scroll_bar(scroll)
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
        .children(flyout_el);

    if flyout.is_open() {
        let fly_rect = cx.window_layout("attention-flyout");
        let btn_rect = cx.window_layout("attention-list-toggle");
        view_row.on_any_press(move |app: &mut App, _: PointerButton, at: PointerEvent, _: &mut Tx| {
            let inside = |rect: Option<[f32; 4]>| {
                rect.is_some_and(|[x, y, w, h]| {
                    at.window_x >= x && at.window_x <= x + w && at.window_y >= y && at.window_y <= y + h
                })
            };
            if !inside(fly_rect) && !inside(btn_rect) {
                super::close_flyout(app, &click_place);
            }
        })
    } else {
        view_row
    }
}

fn list_head(store: &Store, place: &Place, from: Option<&'static str>, page_bar: Option<El>, p: &Palette) -> El {
    match from {
        Some(label) => row()
            .w_full()
            .h(SIZE_BAR)
            .pl(SPACING_1_5)
            .pr(SPACING_2)
            .center_y()
            .child(back_button(place, label, p)),
        None => {
            let title = text(TITLE).font(TEXT_BASE_SEMIBOLD).color(p.foreground).truncate();
            match page_bar {
                Some(bar) => {
                    let bar = if store.sidebar_open() { bar.pl(SPACING_4) } else { bar };
                    bar.child(title)
                }
                None => row()
                    .w_full()
                    .h(SIZE_BAR)
                    .pl(SPACING_4)
                    .pr(SPACING_2)
                    .center_y()
                    .child(title),
            }
        }
    }
}

fn back_button(place: &Place, label: &'static str, p: &Palette) -> El {
    let target_place = place.clone();
    row()
        .key("attention-back")
        .role("button")
        .label(label)
        .help("Back  Esc")
        .h(BUTTON_SM_HEIGHT)
        .pl(SPACING_1)
        .pr(SPACING_2)
        .gap(SPACING_1)
        .radius(BUTTON_XS_ROUNDED)
        .center_y()
        .hover_fill(p.accent)
        .hover_group()
        .focusable(true)
        .child(
            icon(&icons::CHEVRON_LEFT, SIZE_ICON)
                .color(p.muted_foreground)
                .group_color(p.foreground),
        )
        .child(
            text(label)
                .font(TEXT_SM_MEDIUM)
                .color(p.muted_foreground)
                .group_color(p.foreground),
        )
        .on_press(move |app: &mut App| super::go_back(app, &target_place))
}

#[allow(clippy::too_many_arguments)]
fn narrow_qbar(
    app: &App,
    place: &Place,
    from: Option<&'static str>,
    page_bar: Option<El>,
    waiting: &Waiting,
    index: usize,
    total: usize,
    flyout: Flyout,
    k: &Kit,
    p: &Palette,
) -> El {
    let list_label = format!("{} of {}", index + 1, total);
    let is_open = flyout.is_open();
    let toggle_place = place.clone();
    let hover_place = place.clone();
    let list_btn = row()
        .key("attention-list-toggle")
        .role("button")
        .label(format!("Questions, {list_label}"))
        .h(BUTTON_SM_HEIGHT)
        .px(SPACING_2)
        .gap(SPACING_1_5)
        .radius(BUTTON_XS_ROUNDED)
        .center_y()
        .focusable(true)
        .expanded(is_open)
        .hover_group()
        .child(
            icon(&icons::VIEW_LIST, SIZE_ICON)
                .color(if is_open { p.foreground } else { p.muted_foreground })
                .group_color(p.foreground),
        )
        .child(
            text(list_label)
                .font(TEXT_XS_MEDIUM)
                .color(if is_open { p.foreground } else { p.muted_foreground })
                .group_color(p.foreground),
        )
        .on_press(move |app: &mut App| super::toggle_flyout(app, &toggle_place))
        .on_hover_change(move |app: &mut App, inside: bool, tx: &mut Tx| {
            super::flyout_hover(app, &hover_place, true, inside, tx);
        });
    let list_btn = match is_open {
        true => list_btn.fill(p.selected),
        false => list_btn.hover_fill(p.accent),
    };

    let prev_place = place.clone();
    let prev = icon_button(&icons::CHEVRON_UP, "Previous question  ⌥↑", false)
        .control_size(ControlSize::Small)
        .disabled(index == 0)
        .on_press(move |app: &mut App| {
            super::step_question(app, &prev_place, -1, None);
        })
        .build(k)
        .key("attention-prev");
    let next_place = place.clone();
    let next = icon_button(&icons::CHEVRON_DOWN, "Next question  ⌥↓", false)
        .control_size(ControlSize::Small)
        .disabled(index + 1 >= total)
        .on_press(move |app: &mut App| {
            super::step_question(app, &next_place, 1, None);
        })
        .build(k)
        .key("attention-next");

    let info = row_info(app, waiting);
    let dismiss = dismiss_button(app, &info, p);

    let bar = match page_bar {
        Some(bar) => {
            let bar = if app[&STORE].sidebar_open() {
                bar.pl(SPACING_1_5)
            } else {
                bar
            };
            bar.pr(SPACING_2)
        }
        None => row().w_full().h(SIZE_BAR).pl(SPACING_1_5).pr(SPACING_2).center_y(),
    };
    bar.key("attention-qbar")
        .gap(SPACING_1)
        .fill(p.background)
        .children(from.map(|label| back_button(place, label, p)))
        .child(list_btn)
        .child(spacer())
        .child(prev)
        .child(next)
        .children(dismiss)
}

#[allow(clippy::too_many_arguments)]
fn question_head(
    app: &App,
    place: &Place,
    waiting: &Waiting,
    is_pair: bool,
    is_page: bool,
    open: Option<&OpenThing>,
    k: &Kit,
    p: &Palette,
) -> El {
    let store = &app[&STORE];
    let info = row_info(app, waiting);
    let dismiss = is_pair.then(|| dismiss_button(app, &info, p)).flatten();
    let has_dismiss = dismiss.is_some();

    let title_el = selectable(
        text(info.title())
            .font(TEXT_BASE_SEMIBOLD)
            .color(p.foreground)
            .wrap_anywhere()
            .grow(1.0)
            .shrink()
            .min_w(0.0),
    );
    let title_row = row()
        .w_full()
        .items_start()
        .gap(SPACING_3)
        .pr(if has_dismiss { 0.0 } else { SPACING_2 })
        .min_h(BUTTON_XS_HEIGHT)
        .child(title_el)
        .children(dismiss);
    let title_row = match is_page && is_pair {
        true => title_row.window_drag(),
        false => title_row,
    };

    let (env_id, _, _) = context_of(waiting);
    let machine = environment_place(&store.snapshot().state, env_id)
        .label
        .unwrap_or_else(|| HERE_WITHIN.into());
    let who = match info.asker {
        Some(session) if !info.is_away && agent::can_open_session(store, session) => {
            let (env, sid) = (session.environment_id().to_owned(), session.id().to_owned());
            let name = info.asker_name().to_owned();
            row()
                .key("attention-open-session")
                .role("button")
                .label(name.clone())
                .help("Open session")
                .radius(RADIUS_SM)
                .center_y()
                .focusable(true)
                .hover_fill(p.accent)
                .child(text(name).font(TEXT_XS_MEDIUM).color(p.foreground).truncate())
                .on_press(move |app: &mut App| app[&STORE].open_session(&env, &sid))
        }
        Some(_) if !info.is_away => text(info.asker_name())
            .font(TEXT_XS_MEDIUM)
            .color(p.foreground)
            .truncate(),
        _ => text(info.asker_name())
            .font(TEXT_XS_MEDIUM)
            .color(p.muted_foreground)
            .truncate(),
    };

    let issue_btn = match waiting {
        Waiting::Item(OpenAsk { ask, .. }) => issue_of(store.snapshot(), ask.info, ask.environment_id).map(|issue| {
            let at = IssueRef::of(ask.environment_id, issue);
            let label = format!("I-{}", at.number);
            let place = place.clone();
            let ask_key = info.key.clone();
            let is_open = open.is_some_and(|o| o.target == OpenTarget::Issue(at.clone()));
            let btn = row()
                .key("attention-issue-link")
                .role("button")
                .label(label.clone())
                .help(format!("{label} {}", issue.title.as_str()))
                .px(SPACING_1)
                .radius(RADIUS_SM)
                .center_y()
                .hover_group()
                .focusable(true)
                .child(
                    text(label)
                        .font(TEXT_XS)
                        .color(if is_open { p.foreground } else { p.muted_foreground })
                        .group_color(p.foreground),
                )
                .on_press(move |app: &mut App| super::visit_issue(app, &place, &ask_key, at.clone()));
            match is_open {
                true => btn.fill(p.selected),
                false => btn.hover_fill(p.accent),
            }
        }),
        Waiting::Agent { .. } => None,
    };

    let age = relative_time(Some(waiting.at() as i64), now());
    let asker_chip = row()
        .center_y()
        .gap(SPACING_1_5)
        .child(info.lead(SIZE_ICON, k))
        .child(who);
    let facts = row()
        .flex_wrap()
        .center_y()
        .gap(SPACING_2)
        .shrink()
        .min_w(0.0)
        .child(asker_chip)
        .child(text(format!("on {machine}")).font(TEXT_XS).color(p.muted_foreground))
        .children(issue_btn)
        .child(text(age).font(TEXT_XS).color(p.muted_foreground));

    let here = open_or_said(app, place, waiting, open, k, p);
    let agent_row = row()
        .w_full()
        .center_y()
        .gap(SPACING_3)
        .pr(if open.is_some() { SPACING_1 } else { SPACING_2 })
        .min_h(BUTTON_ICON_XS_SIZE)
        .child(facts)
        .child(here);

    col()
        .key("attention-head")
        .w_full()
        .pl(SPACING_4)
        .pr(SPACING_2)
        .py(SPACING_2)
        .gap(SPACING_0_5)
        .fill(p.background)
        .child(title_row)
        .child(agent_row)
}

fn open_or_said(app: &App, place: &Place, waiting: &Waiting, open: Option<&OpenThing>, k: &Kit, p: &Palette) -> El {
    let right = row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .justify_end()
        .center_y()
        .gap(SPACING_1);
    if let Some(open) = open {
        let (glyph, name, external_url) = match &open.target {
            OpenTarget::Issue(at) => {
                let glyph = app[&STORE]
                    .issue(at)
                    .map(|issue| status_icon(issue.status, SIZE_ICON_SM, p))
                    .unwrap_or_else(|| icon(&icons::CIRCLE_CHECK, SIZE_ICON_SM).color(p.muted_foreground));
                (glyph, format!("I-{}", at.number), None)
            }
            OpenTarget::Link(link) => {
                let glyph = open_link_icon(app, waiting, link, p);
                let name = display_name(app, link);
                let ext = (link.kind == AttentionLinkKind::Pull).then(|| link.target.clone());
                (glyph, name, ext)
            }
        };
        let ext_btn = external_url.map(|url| {
            icon_button(&icons::EXTERNAL_LINK, "Open in browser", false)
                .control_size(ControlSize::Small)
                .on_press(move |app: &mut App, tx: &mut Tx| prose::open_url(app, &url, tx))
                .build(k)
                .key("attention-open-external")
        });
        let close_place = place.clone();
        let close_btn = icon_button(&icons::X, "Close  Esc", false)
            .control_size(ControlSize::Small)
            .on_press(move |app: &mut App| {
                super::close_open(app, &close_place);
            })
            .build(k)
            .key("attention-close-thing");
        return right
            .child(
                row()
                    .shrink()
                    .min_w(0.0)
                    .gap(SPACING_1_5)
                    .center_y()
                    .child(glyph)
                    .child(text(name).font(TEXT_XS_MEDIUM).color(p.foreground).truncate()),
            )
            .children(ext_btn)
            .child(close_btn);
    }
    if let Some((said, _)) = &app[&ATTENTION].said {
        return right.child(
            row()
                .key("attention-said")
                .shrink()
                .min_w(0.0)
                .gap(SPACING_1)
                .center_y()
                .child(icon(&icons::CHECK, SIZE_ICON_SM).color(p.done))
                .child(text(said.as_str()).font(TEXT_XS).color(p.done).truncate()),
        );
    }
    right
}

fn open_link_icon(
    app: &App,
    waiting: &Waiting,
    link: &vibest_state::attention_links::AttentionLink,
    p: &Palette,
) -> El {
    let store = &app[&STORE];
    if link.kind == AttentionLinkKind::Pull
        && let (Some(repo), Some(number)) = (&link.repository, link.number)
        && let Some(row) = app[&ATTENTION]
            .pulls(app)
            .iter()
            .find(|r| r.number == number && r.repository.eq_ignore_ascii_case(repo))
    {
        return icon(&icons::PULL_REQUEST, SIZE_ICON_SM).color(pull_color(row.state, p));
    }
    if link.kind == AttentionLinkKind::Issue {
        let (env_id, proj_id, _) = context_of(waiting);
        if let Some(at) = resolve_issue_ref(store, env_id, proj_id, link)
            && let Some(issue) = store.issue(&at)
        {
            return status_icon(issue.status, SIZE_ICON_SM, p);
        }
    }
    icon(kind_icon(link.kind), SIZE_ICON_SM).color(p.muted_foreground)
}

fn dismiss_button(app: &App, info: &RowInfo<'_>, p: &Palette) -> Option<El> {
    let project_id = info
        .project_id
        .as_ref()
        .filter(|_| !info.is_away && !info.is_closed && !sending(app, &info.key))?
        .clone();
    let key = info.key.clone();
    Some(
        row()
            .key("attention-dismiss")
            .role("button")
            .label("Dismiss")
            .help("Close it without an answer")
            .h(BUTTON_XS_HEIGHT)
            .px(BUTTON_XS_PADDING)
            .radius(BUTTON_XS_ROUNDED)
            .center_y()
            .hover_fill(p.accent)
            .hover_group()
            .focusable(true)
            .child(
                text("Dismiss")
                    .font(TEXT_XS_MEDIUM)
                    .color(p.muted_foreground)
                    .group_color(p.foreground),
            )
            .on_press(move |app: &mut App| resolve(app, &key, &project_id, None, "Dismissed")),
    )
}
