//! Headers and bars for the shared Attention view: the list head (`Attention` or `< Overview`), the narrow `N of M`
//! bar, and the question header (title, Dismiss, agent line, open thing indicator / Comment button / close, or kept
//! comment count).

use rune::{El, Tx, col, icon, row, spacer, text};
use rune_kit::{ControlSize, Kit};
use vibest_client::live::now;
use vibest_client::model::issue_of;
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::attention_links::{AttentionLinkKind, attention_link, web_host};
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::{HERE_WITHIN, environment_place, relative_time};
use vibest_state::panel_tabs::{IssueRef, file_name};
use vibest_ui::changed::pull_color;
use vibest_ui::icons;
use vibest_ui::parts::{icon_button, icon_place, status_icon};
use vibest_ui::prose::{self, selectable};
use vibest_ui::style::{
    BUTTON_ICON_XS_SIZE, BUTTON_SM_HEIGHT, BUTTON_XS_HEIGHT, BUTTON_XS_PADDING, BUTTON_XS_ROUNDED, RADIUS_SM, SIZE_BAR,
    SIZE_ICON, SIZE_ICON_SM, SPACING_0_5, SPACING_1, SPACING_1_5, SPACING_2, SPACING_3, SPACING_4, TEXT_BASE_SEMIBOLD,
    TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;

use super::comments;
use super::links::{display_name, kind_icon};
use super::list::{RowInfo, row_info};
use super::state::{Flyout, OpenTarget, OpenThing, Place, ReturnLink, context_of, resolve_issue_ref, waiting_key};
use super::{ATTENTION, TITLE, agent, sending};

pub(super) fn list_head(
    store: &Store,
    place: &Place,
    from: Option<&'static str>,
    page_bar: Option<El>,
    p: &Palette,
) -> El {
    match from {
        Some(label) => row()
            .w_full()
            .h(SIZE_BAR)
            .pl(SPACING_1_5)
            .pr(SPACING_2)
            .center_y()
            .child(back_button(place, label, p)),
        None => {
            let title = text(TITLE)
                .key("attention-list-title")
                .font(TEXT_BASE_SEMIBOLD)
                .color(p.foreground)
                .truncate();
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
pub(super) fn narrow_qbar(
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
                .font_features([(*b"tnum", 1)])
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
pub(super) fn question_head(
    app: &App,
    place: &Place,
    waiting: &Waiting,
    is_pair: bool,
    is_page: bool,
    open: Option<&OpenThing>,
    comments_open: bool,
    k: &Kit,
    p: &Palette,
) -> El {
    let store = &app[&STORE];
    let info = row_info(app, waiting);
    let dismiss = is_pair.then(|| dismiss_button(app, &info, p)).flatten();
    let has_dismiss = dismiss.is_some();

    let title_el = selectable(
        text(info.title())
            .key("attention-title")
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
            let is_open = open.is_some_and(|o| {
                o.target == OpenTarget::Issue(at.clone())
                    || o.among_link
                        .as_ref()
                        .is_some_and(|l| l.kind == AttentionLinkKind::Issue && l.number == Some(at.number))
            });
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
                .on_press(move |app: &mut App| {
                    super::open_target(
                        app,
                        &place,
                        &ask_key,
                        OpenTarget::Issue(at.clone()),
                        Some(ReturnLink::key("attention-question", "attention-issue-link")),
                    )
                });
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
        .child(icon_place(info.lead(SIZE_ICON_SM, k)))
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

    let here = open_or_said(app, place, waiting, open, comments_open, k, p);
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

fn open_or_said(
    app: &App,
    place: &Place,
    waiting: &Waiting,
    open: Option<&OpenThing>,
    comments_open: bool,
    k: &Kit,
    p: &Palette,
) -> El {
    let right = row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .justify_end()
        .center_y()
        .gap(SPACING_1);
    if let Some(open) = open {
        let web_head = |fallback_url: &str| {
            let live = app[&ATTENTION].viewers.and_then(|viewers| (viewers.web_meta)(app));
            let (url, title) = match live {
                Some((url, title)) => (url, title),
                None => (fallback_url.to_owned(), None),
            };
            let name = title.unwrap_or_else(|| web_host(&url).unwrap_or_else(|| url.clone()));
            let glyph = icon(kind_icon(AttentionLinkKind::Web), SIZE_ICON_SM).color(p.muted_foreground);
            (glyph, name, Some(url))
        };
        let (glyph, name, external_url) = match &open.target {
            OpenTarget::Issue(at) => {
                let glyph = app[&STORE]
                    .issue(at)
                    .map(|issue| status_icon(issue.status, SIZE_ICON_SM, p))
                    .unwrap_or_else(|| icon(&icons::CIRCLE_CHECK, SIZE_ICON_SM).color(p.muted_foreground));
                (glyph, format!("I-{}", at.number), None)
            }
            OpenTarget::File(file) => {
                let kind = attention_link(&file.path).map_or(AttentionLinkKind::Document, |link| link.kind);
                let glyph = icon(kind_icon(kind), SIZE_ICON_SM).color(p.muted_foreground);
                (glyph, file_name(&file.path).to_owned(), None)
            }
            OpenTarget::Web(url) => web_head(url),
            OpenTarget::Link(link) if link.kind == AttentionLinkKind::Web => web_head(&link.target),
            OpenTarget::Link(link) => {
                let glyph = open_link_icon(app, waiting, link, p);
                let name = display_name(app, link);
                let ext = (link.kind == AttentionLinkKind::Pull).then(|| link.target.clone());
                (glyph, name, ext)
            }
        };
        let comment_btn = app[&ATTENTION]
            .viewers
            .and_then(|viewers| (viewers.file_comment_button)(app, k));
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
            .on_press(move |app: &mut App, tx: &mut Tx| {
                super::close_open(app, &close_place, tx);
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
            .children(comment_btn)
            .children(ext_btn)
            .child(close_btn);
    }
    let ask = waiting_key(waiting);
    if let Some(pill) = comments::pill_button(place, comments::count(app, &ask), comments_open, false, p) {
        return right.child(pill);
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
            .on_press(move |app: &mut App, tx: &mut Tx| {
                comments::dismiss_with_check(app, key.clone(), project_id.clone(), tx)
            }),
    )
}
