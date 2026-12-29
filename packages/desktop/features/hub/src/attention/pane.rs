//! The bottom question pane shared by a project's panel and the page Attention: title and queue navigation, metadata,
//! leading words (cut to four whole lines with "Show more"), whole controls, "To look at" evidence chips, and the pinned
//! answer bar.

use rune::{Cx, El, PointerPress, ScrollSpec, Tx, col, icon, row, text};
use rune_kit::{Button, ButtonVariant, Kit, KitCx as _};
use vibest_client::model::{asker, issue_of};
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::evidence::{Evidence, EvidenceKind, extract_evidence};
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::{Session, millis};
use vibest_state::panel_tabs::IssueRef;
use vibest_state::pulls::PullRow;
use vibest_ui::changed::pull_icon;
use vibest_ui::parts::{auto_pane, file_glyph, icon_button, ringed};
use vibest_ui::prose::readable;
use vibest_ui::style::{
    BORDER_LINE, BUTTON_ICON_XS_SIZE, BUTTON_SM_HEIGHT, COMPOSER_HEIGHT, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS_MD,
    SIZE_ICON_SM, SIZE_READ, SPACING_1, SPACING_1_5, SPACING_2, SPACING_3, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_XS,
    TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{hover, icons, motion};

use super::choice::{EvidenceKey, Place, evidence_key, item_evidence_key, waiting_key};
use super::evidence::{MenuOf, exact_member, toggle_evidence, toggle_issue_in_project, waiting_project_id};
use super::item::{answer_key, asked_by, issue_link, item_parts, target_session};
use super::list::resolve_action;
use super::{
    ATTENTION, agent, asks_form, is_away, is_closed, put_away_ask, resolve, select_ask, sending, toggle_hub_issue_ask,
    why_away,
};

/// Minimum upper-pane width at which "Open to the right" is offered on evidence chips.
pub(super) const SPLIT_MIN: f32 = 800.0;
const CHIP_MAX_WIDTH: f32 = 300.0;

/// What evidence is named in or attached to a waiting item, in chip order (PRs, documents, pictures).
pub(super) fn evidence_of(app: &App, waiting: &Waiting) -> Vec<Evidence> {
    let store = &app[&STORE];
    let key = waiting_key(waiting);
    let pulls = app[&ATTENTION].pulls(app);
    let mut texts: Vec<String> = vec![];
    let mut issues = vec![];
    match waiting {
        Waiting::Item(ask) => {
            texts.push(ask.ask.info.summary.to_string());
            if let Some(form) = app[&ATTENTION].forms.get(&key) {
                texts.extend(form.raw_texts());
            }
            if let Some(issue) = issue_of(store.snapshot(), ask.ask.info, ask.ask.environment_id) {
                issues.push(issue);
            }
        }
        Waiting::Agent { session, group } => {
            let asked = agent::asked_by_agent(app, session);
            texts.push(asked.line);
            if let Some(more) = asked.more {
                texts.push(more);
            }
            if let Some(task) = session.session.task.as_deref() {
                texts.push(task.to_owned());
            }
            issues.extend(agent_issues(store, group, session));
        }
    }
    let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
    extract_evidence(&key.0, refs, &issues, pulls)
}

fn agent_issues<'a>(
    store: &'a vibest_client::store::Store,
    group: &vibest_state::groups::ProjectGroup,
    session: &Session,
) -> Vec<&'a vibest_api::types::IssueInfo> {
    let Some(member) = exact_member(group, session.environment_id(), session.session.project_id.as_str()) else {
        return vec![];
    };
    let listed = store
        .snapshot()
        .issues
        .get(session.environment_id())
        .and_then(|by_proj| by_proj.get(member.project.id()));
    listed
        .into_iter()
        .flatten()
        .filter(|issue| {
            issue
                .sessions
                .iter()
                .any(|s| session.is(s.environment_id.as_str(), s.session_id.as_str()))
        })
        .collect()
}

/// Renders the open question pane for `place`, sized up to half (or two thirds when expanded with controls) of
/// `panel_h`. Title, facts, evidence chips, field and buttons stay pinned while the middle takes what remains.
pub(super) fn view(app: &App, cx: &Cx<App>, place: &Place, upper_w: f32, panel_h: f32) -> Option<El> {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (listed, shown) = app[&ATTENTION].listed(place, store, false);
    let shown = shown?;
    let key = waiting_key(&shown);
    let ev_key = evidence_key(store, &shown);
    let id = key.1.clone();
    let is_page = *place == Place::Page;
    let expanded = app[&ATTENTION].expanded.contains(&key);
    let pos = listed.iter().position(|each| waiting_key(each) == key).unwrap_or(0);
    let total = listed.len();
    let prev = pos.checked_sub(1).and_then(|at| listed.get(at)).map(waiting_key);
    let next = listed.get(pos + 1).map(waiting_key);

    let head_key = format!("question-head-{id}");
    let facts_key = format!("question-facts-{id}");
    let look_key = format!("question-look-{id}");
    let ans_key = answer_key(&id);
    let more_key = format!("attention-more-{id}");
    let words_key = format!("question-words-box-{id}");
    let controls_key = format!("question-controls-{id}");

    let default_w = if is_page {
        (upper_w - 2.0 * EDGE).min(SIZE_READ)
    } else {
        (upper_w - 2.0 * SPACING_3).min(SIZE_READ)
    };
    let words_w = cx
        .layout_size(&words_key)
        .map_or(default_w, |[w, _]| w)
        .clamp(120.0, SIZE_READ);

    let base_max_h = (panel_h * 0.5).max(200.0);
    let dock_max_lines = ((base_max_h * 0.22) / TEXT_SM.line_height).floor().clamp(1.0, 4.0) as usize;

    let evidence = evidence_of(app, &shown);
    let pulls = app[&ATTENTION].pulls(app);
    let can_split = upper_w >= SPLIT_MIN;

    let is_agent = matches!(&shown, Waiting::Agent { .. });
    let (title, tone, facts, words, words_cut, controls, answer, has_controls, resolvable) = match &shown {
        Waiting::Item(ask) => build_item(app, cx, ask, is_page, expanded, words_w, dock_max_lines, &k, &p),
        Waiting::Agent { session, .. } => build_agent(app, cx, &shown, session, is_page, &k, &p),
    };

    let height_fraction = if expanded && has_controls { 2.0 / 3.0 } else { 0.5 };
    let max_pane_h = (panel_h * height_fraction).max(200.0).min(panel_h.max(0.0));

    let has_middle =
        (is_agent && words.is_some()) || (!is_agent && (words.is_some() || words_cut || !controls.is_empty()));
    let head_h = cx.layout_size(&head_key).map_or(BUTTON_ICON_XS_SIZE, |[_, h]| h);
    let facts_h = cx.layout_size(&facts_key).map_or(TEXT_XS.line_height, |[_, h]| h);
    let look_h = if !evidence.is_empty() {
        cx.layout_size(&look_key)
            .map_or(TEXT_XS_MEDIUM.line_height + SPACING_1 + BUTTON_SM_HEIGHT, |[_, h]| h)
    } else {
        0.0
    };
    let answer_h = if answer.is_some() {
        cx.layout_size(&ans_key).map_or(COMPOSER_HEIGHT + SPACING_1, |[_, h]| h)
    } else {
        0.0
    };
    let has_words = words.is_some();
    let more_h = if !is_agent && words_cut {
        cx.layout_size(&more_key).map_or(BUTTON_SM_HEIGHT, |[_, h]| h) + SPACING_2
    } else {
        0.0
    };
    let words_min = if !is_agent && has_words {
        TEXT_SM.line_height + SPACING_2
    } else {
        0.0
    };
    let controls_measured = (!is_agent && !controls.is_empty()).then(|| cx.layout_size(&controls_key).map(|[_, h]| h));
    let pinned_with_look_gaps =
        (2 + usize::from(has_middle) + usize::from(!evidence.is_empty()) + usize::from(answer.is_some()))
            .saturating_sub(1) as f32
            * SPACING_2;
    let room_with_look =
        (max_pane_h - (2.0 * SPACING_2 + pinned_with_look_gaps + head_h + facts_h + look_h + answer_h)).max(0.0);
    let scroll_gaps = (2 + usize::from(answer.is_some())) as f32 * SPACING_2;
    let room_without_look = (max_pane_h - (2.0 * SPACING_2 + scroll_gaps + head_h + facts_h + answer_h)).max(0.0);
    let min_middle = 4.0 * TEXT_SM.line_height;
    let controls_need_more =
        |room: f32| controls_measured.is_some_and(|measured| measured.is_none_or(|h| h + more_h + words_min > room));
    // Once room is short (low window, long title, or many evidence chips), scroll the chips with the words and
    // controls so the middle never collapses and the reply bar stays in view.
    let scroll_look = !evidence.is_empty()
        && if has_middle {
            room_with_look < min_middle || controls_need_more(room_with_look)
        } else {
            look_h > room_without_look
        };
    let remaining = if scroll_look { room_without_look } else { room_with_look };

    let head = header(place, &key, &title, tone, total, prev, next, resolvable, &k, &p)
        .key(head_key)
        .shrink_by(0.0);
    let facts = facts.key(facts_key).shrink_by(0.0);
    let look = (!evidence.is_empty()).then(|| {
        evidence_section(app, place, &ev_key, &shown, &evidence, pulls, can_split, &p)
            .key(look_key)
            .shrink_by(0.0)
    });
    let (scrolled_look, pinned_look) = if scroll_look { (look, None) } else { (None, look) };

    let middle = if is_agent {
        let content = match (words, scrolled_look) {
            (Some(body), Some(look)) => Some(col().w_full().gap(SPACING_2).child(body.max_w(SIZE_READ)).child(look)),
            (Some(body), None) => Some(body.max_w(SIZE_READ)),
            (None, Some(look)) => Some(look),
            (None, None) => None,
        };
        content.map(|body| {
            k.scroll_bar(
                col()
                    .key(format!("question-agent-scroll-{id}"))
                    .w_full()
                    .shrink()
                    .min_h(0.0)
                    .scroll(ScrollSpec { stick_bottom: false })
                    .child(body),
            )
        })
    } else {
        let more_button = words_cut.then(|| {
            let toggle_key = key.clone();
            let label = if expanded { "Show less" } else { "Show more" };
            Button::new(label)
                .variant(ButtonVariant::GhostMuted)
                .on_press(move |app: &mut App| app[&ATTENTION].toggle_expanded(toggle_key.clone()))
                .build(&k)
                .key(more_key.clone())
                .pl(0.0)
                .self_start()
                .shrink_by(0.0)
        });

        let controls_block = (!controls.is_empty()).then(|| {
            col()
                .key(controls_key.clone())
                .w_full()
                .max_w(SIZE_READ)
                .gap(SPACING_2)
                .shrink_by(0.0)
                .children(controls)
        });

        // If controls or evidence chips do not fit cleanly into the remaining middle height, scroll words, controls,
        // and chips together so nothing is clipped and the pinned reply bar always stays in sight.
        let controls_overflow = scroll_look || controls_need_more(remaining);

        if controls_overflow {
            let words_plain =
                words.map(|words| readable(col().key(words_key.clone()).w_full().max_w(SIZE_READ).child(words)));
            let combined = col()
                .w_full()
                .gap(SPACING_2)
                .children(words_plain)
                .children(more_button)
                .children(controls_block)
                .children(scrolled_look);
            Some(
                k.scroll_bar(
                    col()
                        .key(format!("question-body-scroll-{id}"))
                        .w_full()
                        .shrink()
                        .min_h(0.0)
                        .scroll(ScrollSpec { stick_bottom: false })
                        .child(combined),
                ),
            )
        } else {
            let words_block = words.map(|words| {
                let inner = readable(col().w_full().max_w(SIZE_READ).child(words));
                let scroll = col()
                    .key(words_key.clone())
                    .w_full()
                    .shrink()
                    .min_h(0.0)
                    .scroll(ScrollSpec { stick_bottom: false })
                    .child(inner);
                k.scroll_bar(scroll)
            });
            let has_any = words_block.is_some() || more_button.is_some() || controls_block.is_some();
            has_any.then(|| {
                col()
                    .w_full()
                    .shrink()
                    .min_h(0.0)
                    .gap(SPACING_2)
                    .children(words_block)
                    .children(more_button)
                    .children(controls_block)
            })
        }
    };

    let answer = answer.map(|answer| col().key(ans_key).w_full().pt(SPACING_1).shrink_by(0.0).child(answer));

    let body = motion::at_once(
        col()
            .key(format!("question-pane-{id}"))
            .w_full()
            .shrink()
            .min_w(0.0)
            .min_h(0.0)
            .px(SPACING_3)
            .py(SPACING_2)
            .gap(SPACING_2)
            .child(head)
            .child(facts)
            .children(middle)
            .children(pinned_look)
            .children(answer),
    );

    let inner = if is_page {
        col()
            .w_full()
            .shrink()
            .min_w(0.0)
            .min_h(0.0)
            .items_center()
            .child(body.max_w(SIZE_READ + 2.0 * SPACING_3))
    } else {
        body
    };

    Some(
        auto_pane(&k, inner)
            .key("question-pane")
            .label("The open question")
            .role("region")
            .max_h(max_pane_h)
            .transition(motion::fade()),
    )
}

#[allow(clippy::type_complexity, clippy::too_many_arguments)]
fn build_item(
    app: &App,
    cx: &Cx<App>,
    ask: &OpenAsk,
    is_page: bool,
    expanded: bool,
    words_w: f32,
    dock_max_lines: usize,
    k: &Kit,
    p: &Palette,
) -> (
    String,
    rune::Color,
    El,
    Option<El>,
    bool,
    Vec<El>,
    Option<El>,
    bool,
    Option<(String, bool)>,
) {
    let store = &app[&STORE];
    let (info, on) = (ask.ask.info, ask.ask.environment_id);
    let key = (on.to_owned(), info.attention_id.to_string());
    let is_kept = app[&ATTENTION].known.get(&key).is_some_and(|known| known.is_closed);
    let tone = if why_away(store, ask).is_some() {
        p.dim
    } else {
        p.foreground
    };
    let parts = item_parts(app, cx, ask, is_kept, expanded, words_w, dock_max_lines, k);
    let open_key = parts
        .has_form_view
        .then(|| target_session(store, ask).map(|_| format!("attention-open-{}", info.attention_id.as_str())))
        .flatten();
    let issue = issue_of(store.snapshot(), info, on).map(|issue| {
        let at = IssueRef::of(on, issue);
        let ev_key = item_evidence_key(&key);
        let is_active = app[&ATTENTION].is_issue_open(app, is_page, &ev_key, &at);
        let project = ask.group.key.clone();
        issue_link(
            ask,
            issue,
            is_active,
            move |app: &mut App| {
                if is_page {
                    toggle_hub_issue_ask(app, ev_key.clone(), at.clone());
                } else {
                    toggle_issue_in_project(app, &ev_key, &project, &at);
                }
            },
            p,
        )
    });
    let asker = asker(ask.group, info, on);
    let project = is_page.then_some(ask.group.label.as_str());
    let facts = asked_by(
        app,
        asker,
        open_key,
        on,
        millis(&info.updated_at),
        false,
        issue,
        project,
        k,
    );
    let resolvable = (!is_away(store, ask) && !is_closed(app, &key) && !sending(app, &key))
        .then(|| (info.project_id.to_string(), asks_form(info)));
    let has_controls = !parts.controls.is_empty();
    (
        info.summary.to_string(),
        tone,
        facts,
        parts.words,
        parts.words_cut,
        parts.controls,
        parts.answer,
        has_controls,
        resolvable,
    )
}

#[allow(clippy::type_complexity)]
fn build_agent(
    app: &App,
    cx: &Cx<App>,
    waiting: &Waiting,
    session: &Session,
    is_page: bool,
    k: &Kit,
    p: &Palette,
) -> (
    String,
    rune::Color,
    El,
    Option<El>,
    bool,
    Vec<El>,
    Option<El>,
    bool,
    Option<(String, bool)>,
) {
    let key = waiting_key(waiting);
    let known = app[&ATTENTION].known.get(&key);
    let parts = agent::parts(app, cx, session, known, k);
    let project = is_page.then_some(waiting.group().label.as_str());
    let facts = asked_by(
        app,
        Some(session),
        parts.open_in_facts,
        session.environment_id(),
        session.active_at(),
        parts.names_agent,
        None,
        project,
        k,
    );
    let body = (!parts.body.is_empty()).then(|| col().w_full().shrink().min_h(0.0).gap(SPACING_2).children(parts.body));
    (
        parts.line,
        p.foreground,
        facts,
        body,
        false,
        vec![],
        parts.answer,
        parts.has_controls,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
fn header(
    place: &Place,
    key: &AskKey,
    title: &str,
    tone: rune::Color,
    total: usize,
    prev: Option<AskKey>,
    next: Option<AskKey>,
    resolvable: Option<(String, bool)>,
    k: &Kit,
    p: &Palette,
) -> El {
    let count = text(format!("{total} left")).font(TEXT_XS).color(p.muted_foreground);
    let nav = (total > 1).then(|| {
        let place_prev = place.clone();
        let place_next = place.clone();
        let prev_btn = icon_button(&icons::CHEVRON_LEFT, "Previous waiting item", false)
            .side(BUTTON_ICON_XS_SIZE)
            .disabled(prev.is_none())
            .on_press(move |app: &mut App| {
                if let Some(prev) = prev.clone() {
                    select_ask(app, place_prev.clone(), prev);
                }
            })
            .build(k)
            .key("attention-prev");
        let next_btn = icon_button(&icons::CHEVRON_RIGHT, "Next waiting item", false)
            .side(BUTTON_ICON_XS_SIZE)
            .disabled(next.is_none())
            .on_press(move |app: &mut App| {
                if let Some(next) = next.clone() {
                    select_ask(app, place_next.clone(), next);
                }
            })
            .build(k)
            .key("attention-next");
        row().center_y().gap(SPACING_1).child(prev_btn).child(next_btn)
    });
    let resolve_btn = resolvable.map(|(project_id, has_form)| {
        let ask = key.clone();
        let (glyph, label) = resolve_action(has_form);
        icon_button(glyph, label, false)
            .side(BUTTON_ICON_XS_SIZE)
            .on_press(move |app: &mut App| resolve(app, &ask, &project_id, None))
            .build(k)
            .key(format!("attention-pane-resolve-{}", key.1))
    });
    let put_away_place = place.clone();
    let put_away = icon_button(&icons::CHEVRON_DOWN, "Put away", false)
        .side(BUTTON_ICON_XS_SIZE)
        .on_press(move |app: &mut App| put_away_ask(app, put_away_place.clone()))
        .build(k)
        .key("attention-put-away");
    row()
        .w_full()
        .items_start()
        .gap(INLINE_GAP)
        .child(
            text(title)
                .font(TEXT_BASE_SEMIBOLD)
                .color(tone)
                .wrap()
                .grow(1.0)
                .shrink()
                .min_w(0.0),
        )
        .child(
            row()
                .h(BUTTON_ICON_XS_SIZE)
                .center_y()
                .gap(INLINE_GAP_TIGHT)
                .child(count)
                .children(nav)
                .children(resolve_btn)
                .child(put_away),
        )
}

#[allow(clippy::too_many_arguments)]
fn evidence_section(
    app: &App,
    place: &Place,
    owner: &EvidenceKey,
    waiting: &Waiting,
    items: &[Evidence],
    pulls: &[PullRow],
    can_split: bool,
    p: &Palette,
) -> El {
    let is_page = *place == Place::Page;
    let project_key = waiting.group().key.clone();
    let project_id = waiting_project_id(waiting).to_owned();
    let chips = items.iter().map(|ev| {
        let active = app[&ATTENTION].is_evidence_open(app, is_page, owner, ev);
        let mark = match &ev.kind {
            EvidenceKind::Pull { repository, number, .. } => {
                let state = pulls
                    .iter()
                    .find(|row| row.number == *number && row.repository.eq_ignore_ascii_case(repository))
                    .map(|row| row.state);
                match state {
                    Some(state) => pull_icon(state, p),
                    None => icon(&icons::PULL_REQUEST, SIZE_ICON_SM).color(p.muted_foreground),
                }
            }
            EvidenceKind::Document { path, .. } | EvidenceKind::Picture { path, .. } => file_glyph(path, p),
        };
        let label = ev.label.clone();
        let help = ev.detail.clone();
        let chip_key = format!("ev-{}", ev.id);
        let owner_click = owner.clone();
        let ev_click = ev.clone();
        let proj_click = project_key.clone();
        let pid_click = project_id.clone();
        let mut inner = row()
            .key(chip_key.clone())
            .label(label.as_str())
            .focusable(true)
            .focus_on_press()
            .h(BUTTON_SM_HEIGHT)
            .max_w(CHIP_MAX_WIDTH)
            .px(SPACING_2)
            .gap(SPACING_1_5)
            .center_y()
            .radius(RADIUS_MD)
            .child(mark)
            .child(
                text(label)
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .truncate()
                    .shrink()
                    .min_w(0.0),
            )
            .on_press(move |app: &mut App, tx: &mut Tx| {
                toggle_evidence(app, is_page, &owner_click, &proj_click, &pid_click, &ev_click, tx);
            });
        if active {
            inner = inner.help(help);
        }
        let mut chip = ringed(inner, p);
        chip = match active {
            true => chip.fill(p.selected),
            false => chip.fill(p.card).border(BORDER_LINE, p.input).hover_fill(p.accent),
        };
        if can_split {
            let owner_menu = owner.clone();
            let ev_menu = ev.clone();
            let proj_menu = project_key.clone();
            let pid_menu = project_id.clone();
            chip = chip.on_secondary_press(move |app: &mut App, press: PointerPress, _: &mut Tx| {
                app[&ATTENTION].open_menu(MenuOf::EvidenceRight {
                    is_page,
                    owner: owner_menu.clone(),
                    project: proj_menu.clone(),
                    project_id: pid_menu.clone(),
                    evidence: ev_menu.clone(),
                    x: press.x,
                    y: press.y,
                });
            });
        }
        if !active {
            chip = hover::trigger(chip, format!("ev-look-{}-{}", owner.1, ev.id), 0.4, 0.3);
        }
        chip
    });
    col()
        .key("question-to-look-at")
        .w_full()
        .gap(SPACING_1)
        .child(text("To look at").font(TEXT_XS_MEDIUM).color(p.muted_foreground))
        .child(row().w_full().flex_wrap().gap(SPACING_1).children(chips))
}
