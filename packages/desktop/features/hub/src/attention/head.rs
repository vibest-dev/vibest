//! Top row and list header for the shared Attention view: the `Attention` list head on the all-projects page, and
//! the single fixed top row showing either who asks or the open thing's back button on the left and the question
//! switcher (`N of M`, up, down) and Dismiss on the right.

use rune::{El, Tx, icon, row, text};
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
    BUTTON_SM_HEIGHT, BUTTON_SM_ROUNDED, BUTTON_XS_HEIGHT, BUTTON_XS_PADDING, BUTTON_XS_ROUNDED, RADIUS_SM, SIZE_BAR,
    SIZE_ICON, SIZE_ICON_SM, SPACING_1, SPACING_1_5, SPACING_2, SPACING_3, SPACING_4, TEXT_BASE_SEMIBOLD,
    TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;

use super::comments;
use super::links::{display_name, kind_icon};
use super::list::{RowInfo, row_info};
use super::state::{Flyout, OpenTarget, OpenThing, Place, ReturnLink, context_of, resolve_issue_ref, waiting_key};
use super::{ATTENTION, TITLE, agent, sending};

pub(super) fn list_head(store: &Store, page_bar: Option<El>, p: &Palette) -> El {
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

pub(super) fn question_title(title: &str, p: &Palette) -> El {
    selectable(
        text(title)
            .font(TEXT_BASE_SEMIBOLD)
            .color(p.foreground)
            .wrap_anywhere()
            .w_full(),
    )
}

#[allow(clippy::too_many_arguments)]
pub(super) fn top_bar(
    app: &App,
    place: &Place,
    page_bar: Option<El>,
    waiting: &Waiting,
    index: usize,
    total: usize,
    is_pair: bool,
    open: Option<&OpenThing>,
    flyout: Flyout,
    comments_open: bool,
    k: &Kit,
    p: &Palette,
) -> El {
    let store = &app[&STORE];
    let is_page = *place == Place::Page;
    let info = row_info(app, waiting);

    let left = match open {
        Some(open) => open_left(app, place, waiting, open, k, p),
        None => who_left(app, place, waiting, &info, k, p),
    };

    let status_right = if open.is_none() {
        let ask = waiting_key(waiting);
        if let Some(pill) = comments::pill_button(place, comments::count(app, &ask), comments_open, false, p) {
            Some(pill)
        } else {
            app[&ATTENTION].said.as_ref().map(|(said, _)| {
                row()
                    .key("attention-said")
                    .max_w(160.0)
                    .shrink()
                    .min_w(0.0)
                    .gap(SPACING_1)
                    .center_y()
                    .child(icon(&icons::CHECK, SIZE_ICON_SM).color(p.done))
                    .child(
                        text(said.as_str())
                            .font(TEXT_XS)
                            .color(p.done)
                            .truncate()
                            .shrink()
                            .min_w(0.0),
                    )
            })
        }
    } else {
        None
    };

    let nav_right = (!is_pair).then(|| {
        let list_label = format!("{} of {}", index + 1, total);
        let is_open = flyout.is_open();
        let toggle_place = place.clone();
        let hover_place = place.clone();
        let list_btn = row()
            .key("attention-list-toggle")
            .role("button")
            .label(format!("Questions, {list_label}"))
            .h(BUTTON_XS_HEIGHT)
            .px(BUTTON_XS_PADDING)
            .gap(SPACING_1_5)
            .radius(BUTTON_XS_ROUNDED)
            .center_y()
            .focusable(true)
            .expanded(is_open)
            .hover_group()
            .child(
                icon(&icons::VIEW_LIST, SIZE_ICON_SM)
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

        row()
            .shrink_by(0.0)
            .center_y()
            .gap(SPACING_1)
            .child(list_btn)
            .child(prev)
            .child(next)
    });

    let dismiss = dismiss_button(app, &info, p);
    let right = row()
        .shrink_by(0.0)
        .center_y()
        .gap(SPACING_1)
        .children(status_right)
        .children(nav_right)
        .children(dismiss);

    let lead = if open.is_some() { SPACING_3 } else { SPACING_4 };
    let bar = match page_bar {
        Some(bar) => {
            let bar = if store.sidebar_open() { bar.pl(lead) } else { bar };
            bar.pr(SPACING_2)
        }
        None => {
            let bar = row().w_full().h(SIZE_BAR).pl(lead).pr(SPACING_2).center_y();
            if is_page && is_pair { bar.window_drag() } else { bar }
        }
    };
    bar.key("attention-qbar")
        .gap(SPACING_2)
        .fill(p.background)
        .child(left)
        .child(right)
}

fn who_left(app: &App, place: &Place, waiting: &Waiting, info: &RowInfo<'_>, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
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
                .shrink()
                .min_w(0.0)
                .radius(RADIUS_SM)
                .center_y()
                .focusable(true)
                .hover_fill(p.accent)
                .child(
                    text(name)
                        .font(TEXT_XS_MEDIUM)
                        .color(p.foreground)
                        .truncate()
                        .shrink()
                        .min_w(0.0),
                )
                .on_press(move |app: &mut App| app[&STORE].open_session(&env, &sid))
        }
        Some(_) if !info.is_away => text(info.asker_name())
            .font(TEXT_XS_MEDIUM)
            .color(p.foreground)
            .truncate()
            .shrink()
            .min_w(0.0),
        _ => text(info.asker_name())
            .font(TEXT_XS_MEDIUM)
            .color(p.muted_foreground)
            .truncate()
            .shrink()
            .min_w(0.0),
    };

    let issue_btn = match waiting {
        Waiting::Item(OpenAsk { ask, .. }) => issue_of(store.snapshot(), ask.info, ask.environment_id).map(|issue| {
            let at = IssueRef::of(ask.environment_id, issue);
            let label = format!("I-{}", at.number);
            let place = place.clone();
            let ask_key = info.key.clone();
            row()
                .key("attention-issue-link")
                .role("button")
                .label(label.clone())
                .help(format!("{label} {}", issue.title.as_str()))
                .shrink_by(0.0)
                .px(SPACING_1)
                .radius(RADIUS_SM)
                .center_y()
                .hover_group()
                .hover_fill(p.accent)
                .focusable(true)
                .child(
                    text(label)
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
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
                })
        }),
        Waiting::Agent { .. } => None,
    };

    let age = relative_time(Some(waiting.at() as i64), now());
    let asker_chip = row()
        .shrink()
        .min_w(0.0)
        .center_y()
        .gap(SPACING_1_5)
        .child(icon_place(info.lead(SIZE_ICON_SM, k)))
        .child(who);
    row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .center_y()
        .gap(SPACING_2)
        .child(asker_chip)
        .child(
            text(format!("on {machine}"))
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .truncate()
                .shrink()
                .min_w(0.0),
        )
        .children(issue_btn)
        .child(text(age).font(TEXT_XS).color(p.muted_foreground).shrink_by(0.0))
}

fn open_left(app: &App, place: &Place, waiting: &Waiting, open: &OpenThing, k: &Kit, p: &Palette) -> El {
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
    let close_place = place.clone();
    let back_btn = row()
        .key("attention-close-thing")
        .role("button")
        .label(format!("Back to question, {name}"))
        .help("Back to the question  Esc")
        .h(BUTTON_SM_HEIGHT)
        .pl(SPACING_1)
        .pr(SPACING_2)
        .gap(SPACING_1_5)
        .radius(BUTTON_SM_ROUNDED)
        .center_y()
        .shrink()
        .min_w(0.0)
        .hover_fill(p.accent)
        .hover_group()
        .focusable(true)
        .child(
            icon(&icons::CHEVRON_LEFT, SIZE_ICON)
                .color(p.muted_foreground)
                .group_color(p.foreground),
        )
        .child(glyph)
        .child(
            text(name)
                .font(TEXT_SM_MEDIUM)
                .color(p.foreground)
                .truncate()
                .shrink()
                .min_w(0.0),
        )
        .on_press(move |app: &mut App, tx: &mut Tx| {
            super::close_open(app, &close_place, tx);
        });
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
    row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .center_y()
        .gap(SPACING_1)
        .child(back_btn)
        .children(comment_btn)
        .children(ext_btn)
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
