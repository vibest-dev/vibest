//! Shared waiting rows and inline unfolded question cards used by both a project's Overview and the page Attention.
//! Clicking a row unfolds its question under its row inside the list; a second click folds it. One question unfolds at
//! a time, with no separate question pane or internal scroll area.

use rune::{Color, Cx, El, Key, KeyEvent, Mods, PointerPress, Transition, Tx, col, el, icon, row, text};
use rune_kit::{Button, ButtonVariant, Kit, KitCx as _};
use vibest_client::live::now;
use vibest_client::model::{AskSection, ask_sections, asker, issue_of};
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::evidence::{Evidence, EvidenceKind, extract_evidence};
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::{Session, relative_time};
use vibest_state::panel_tabs::IssueRef;
use vibest_state::pulls::PullRow;
use vibest_state::watch::{List, unread_lines_of};
use vibest_ui::changed::pull_icon;
use vibest_ui::parts::{file_glyph, raised, ringed, section_label};
use vibest_ui::prose::readable;
use vibest_ui::style::{
    BORDER_LINE, BUTTON_SM_HEIGHT, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, LIST_ROW_PADDING,
    LIST_ROW_ROUNDED, PANEL_CARD_PADDING, RADIUS_MD, RADIUS_SM, SIDEBAR_MENU_BUTTON_HEIGHT, SIZE_ICON_SM, SIZE_READ,
    SIZE_TILE_SM, SPACING_0_5, SPACING_1, SPACING_1_5, SPACING_2, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{hover, icons, motion};

use super::choice::{EvidenceKey, Place, evidence_key, item_evidence_key, waiting_key};
use super::evidence::{EvidenceMenu, exact_member, toggle_evidence, toggle_issue_in_project, waiting_project_id};
use super::hub_slots::toggle_hub_issue_ask;
use super::item::{answer_key, asked_by, issue_link, item_parts, target_session};
use super::list::{AGE_WIDTH, resolve_button, row_info};
use super::{ATTENTION, ROW_GAP, TITLE, agent, select_ask, toggle_ask, why_away};
use crate::unread;

/// Minimum width at which "Open to the right" is offered on "To look at" chips.
pub(super) const SPLIT_MIN: f32 = 800.0;
const CHIP_MAX_WIDTH: f32 = 300.0;

/// The "N waiting for you" section of Overview; None when nothing waits and every machine answered.
pub fn view(app: &App, cx: &Cx<App>) -> Option<El> {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let group = store.group()?;
    let place = Place::Overview(group.key.clone());
    let (listed, shown) = app[&ATTENTION].listed(&place, store);
    let selected = shown.as_ref().map(waiting_key);
    let state = &store.snapshot().state;
    let is_of = |id: &str| group.members.iter().any(|member| member.place.environment_id == id);
    let lines = unread_lines_of(state, &List::Attention, is_of);
    if listed.is_empty() && lines.is_empty() {
        return None;
    }
    let count = store.attention_in(&group.key);
    let heading = (!listed.is_empty()).then(|| {
        let title = match count {
            0 => "Waiting for you".into(),
            n => format!("{n} waiting for you"),
        };
        section_label(&title, p.blocked)
    });
    let errors = unread(lines, &p).into_iter().map(|line| line.px(LIST_ROW_PADDING));
    let rows = listed.iter().map(|waiting| {
        let is_open = selected.as_ref() == Some(&waiting_key(waiting));
        wait_row(app, cx, &place, waiting, is_open, &k)
    });
    Some(
        col()
            .key("overview-needs-you")
            .w_full()
            .gap(SPACING_0_5)
            .on_mount(|app: &mut App, tx: &mut Tx| {
                if app[&ATTENTION].take_section_scroll() {
                    scroll_section(tx);
                }
            })
            .children(heading)
            .children(errors)
            .children(rows),
    )
}

/// The Attention page's waiting list across projects.
pub(super) fn asks(rows: Vec<El>) -> El {
    col().key("asks").label(TITLE).role("list").w_full().children(rows)
}

/// One project's waiting items under its name on the page Attention.
pub(super) fn section_of(app: &App, cx: &Cx<App>, section: &AskSection, selected: Option<&AskKey>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let rows = section.asks.iter().map(|waiting| {
        let is_open = selected == Some(&waiting_key(waiting));
        wait_row(app, cx, &Place::Page, waiting, is_open, k)
    });
    col()
        .key(format!("asks-{}", section.group.key))
        .w_full()
        .gap(ROW_GAP)
        .child(section_label(section.group.label.as_str(), p.muted_foreground))
        .children(rows)
}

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
    store
        .snapshot()
        .issues
        .get(session.environment_id())
        .and_then(|by_proj| by_proj.get(member.project.id()))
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

struct Unfolded {
    title: String,
    tone: Color,
    body: El,
}

fn wait_row(app: &App, cx: &Cx<App>, place: &Place, waiting: &Waiting, is_open: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let info = row_info(app, waiting);
    let key = info.key.clone();
    let id = key.1.clone();
    let is_page = *place == Place::Page;
    let age = relative_time(Some(waiting.at() as i64), now());

    let unfolded = is_open.then(|| {
        let resolve_btn = resolve_button(app, &info, true, k);
        build_question(app, cx, place, waiting, resolve_btn, k, &p)
    });
    let tone = if info.is_away || info.is_closed {
        p.muted_foreground
    } else {
        unfolded.as_ref().map_or(p.foreground, |q| q.tone)
    };
    let title = match &unfolded {
        Some(q) => text(q.title.as_str()).font(TEXT_SM_MEDIUM).color(tone).wrap(),
        None => text(info.summary.as_str()).font(TEXT_SM).color(tone).truncate(),
    };
    let sender = (!is_open && is_page)
        .then(|| info.asker.filter(|_| !info.is_named))
        .flatten()
        .map(|session| {
            text(session.session.title.as_str())
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .truncate()
        });
    let end = row()
        .h(TEXT_SM.line_height)
        .center_y()
        .gap(INLINE_GAP_TIGHT)
        .children(sender)
        .children(
            info.status()
                .map(|words| text(words).font(TEXT_XS).color(p.muted_foreground)),
        )
        .children((!is_open).then(|| resolve_button(app, &info, false, k)).flatten())
        .child(
            row()
                .min_w(AGE_WIDTH)
                .justify_end()
                .child(text(age).font(TEXT_XS).color(p.muted_foreground)),
        );
    let toggle_place = place.clone();
    let toggle_key = key.clone();
    let step_place = place.clone();
    let step_key = key.clone();
    let mut head = row()
        .key(format!("ask-{id}"))
        .label(info.label())
        .focusable(true)
        .expanded(is_open)
        .focus_selected(is_open)
        .w_full()
        .gap(INLINE_GAP)
        .hover_group()
        .hover_fill(p.accent)
        .transition(motion::fade())
        .child(
            row()
                .w(SIZE_TILE_SM)
                .h(TEXT_SM.line_height)
                .center()
                .child(info.lead(k)),
        )
        .child(title.grow(1.0).shrink().min_w(0.0))
        .child(end)
        .on_press(move |app: &mut App| toggle_ask(app, toggle_place.clone(), toggle_key.clone()))
        .on_key(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            event.mods == Mods::NONE && step_row(app, &step_place, &step_key, &event.key, tx)
        });
    if is_page {
        head = head.focus_on_press();
    }
    let head = if is_open {
        ringed(
            head.min_h(LIST_ROW_HEIGHT)
                .px(SPACING_1)
                .py(SPACING_1)
                .items_start()
                .radius(RADIUS_SM),
            &p,
        )
    } else {
        ringed(
            head.h(SIDEBAR_MENU_BUTTON_HEIGHT)
                .px(LIST_ROW_PADDING)
                .center_y()
                .radius(LIST_ROW_ROUNDED),
            &p,
        )
    };

    // Keep `ask-{id}` at the same tree path whether folded or unfolded so toggling never drops keyboard focus.
    let head_wrap = col().key(format!("overview-head-{id}")).w_full();
    if let Some(unfolded) = unfolded {
        let scrolled = key;
        let body = col()
            .w_full()
            .padding(PANEL_CARD_PADDING)
            .transition(Transition::none())
            .on_mount(move |app: &mut App, tx: &mut Tx| {
                let mut page = std::mem::take(&mut app[&ATTENTION]);
                let jump = page.on_item_mount(&app[&STORE], &scrolled);
                app[&ATTENTION] = page;
                if let Some(to_top) = jump {
                    scroll_item(tx, &scrolled, is_page, to_top);
                }
            })
            .child(unfolded.body);
        return raised(col(), &p)
            .key(format!("overview-ask-{id}"))
            .w_full()
            .my(SPACING_0_5)
            .child(head_wrap.padding(SPACING_1).child(head))
            .child(el().w_full().h(BORDER_LINE).fill(p.border))
            .child(body);
    }

    let recovery = match waiting {
        Waiting::Agent { session, .. } if !is_page => {
            vibest_ui::recovery::recovery(session, app[&STORE].at_reset(session), k).map(|rec| {
                col()
                    .w_full()
                    .px(LIST_ROW_PADDING)
                    .pt(SPACING_1)
                    .pb(SPACING_2)
                    .child(rec)
            })
        }
        _ => None,
    };
    col()
        .key(format!("overview-ask-{id}"))
        .w_full()
        .child(head_wrap.child(head))
        .children(recovery)
}

fn step_row(app: &mut App, place: &Place, current: &AskKey, key: &Key, tx: &mut Tx) -> bool {
    let target = {
        let store = &app[&STORE];
        let (listed, _) = app[&ATTENTION].listed(place, store);
        let order: Vec<AskKey> = match place {
            Place::Page => ask_sections(&listed)
                .iter()
                .flat_map(|section| section.asks.iter().copied().map(waiting_key))
                .collect(),
            Place::Overview(_) => listed.iter().map(waiting_key).collect(),
        };
        let pos = order.iter().position(|each| each == current);
        let idx = match (key, pos) {
            (Key::Up, Some(i)) => i.checked_sub(1),
            (Key::Down, Some(i)) => (i + 1 < order.len()).then_some(i + 1),
            (Key::Home, _) => (!order.is_empty()).then_some(0),
            (Key::End, _) => order.len().checked_sub(1),
            _ => None,
        };
        idx.and_then(|i| order.into_iter().nth(i))
    };
    let Some(target) = target else {
        return false;
    };
    let focus_key = format!("ask-{}", target.1);
    select_ask(app, place.clone(), target);
    tx.focus(focus_key, true);
    true
}

#[allow(clippy::too_many_arguments)]
fn build_question(
    app: &App,
    cx: &Cx<App>,
    place: &Place,
    shown: &Waiting,
    resolve_btn: Option<El>,
    k: &Kit,
    p: &Palette,
) -> Unfolded {
    let store = &app[&STORE];
    let key = waiting_key(shown);
    let ev_key = evidence_key(store, shown);
    let id = key.1.clone();
    let is_page = *place == Place::Page;
    let expanded = app[&ATTENTION].expanded.contains(&key);
    let is_agent = matches!(shown, Waiting::Agent { .. });

    let (container_w, split_w) = if is_page {
        let w = cx
            .layout_size("attention-panes")
            .map_or((cx.window_size().0 - 280.0).max(320.0), |[w, _]| w);
        (cx.layout_size("asks").map_or(w.min(SIZE_READ), |[w, _]| w), w)
    } else {
        let ov = cx
            .layout_size("overview")
            .map_or((cx.window_size().0 * 0.5).max(200.0), |[w, _]| w);
        (ov - 2.0 * EDGE, cx.layout_size("panel-places").map_or(ov, |[w, _]| w))
    };
    let default_w = (container_w - 2.0 * (PANEL_CARD_PADDING + BORDER_LINE)).min(SIZE_READ);
    let words_w = cx
        .layout_size(&format!("question-words-box-{id}"))
        .map_or(default_w, |[w, _]| w)
        .clamp(120.0, SIZE_READ);

    let evidence = evidence_of(app, shown);
    let pulls = app[&ATTENTION].pulls(app);
    let (title, tone, facts, words, words_cut, controls, answer) = match shown {
        Waiting::Item(ask) => build_item(app, cx, ask, is_page, expanded, words_w, resolve_btn, k, p),
        Waiting::Agent { session, .. } => build_agent(app, cx, shown, session, k, p),
    };
    let words = words.map(|words| match is_agent {
        true => words.max_w(SIZE_READ),
        false => readable(
            col()
                .key(format!("question-words-box-{id}"))
                .w_full()
                .max_w(SIZE_READ)
                .child(words),
        ),
    });
    let more_button = (!is_agent && words_cut).then(|| {
        let toggle_key = key.clone();
        Button::new(if expanded { "Show less" } else { "Show more" })
            .variant(ButtonVariant::GhostMuted)
            .on_press(move |app: &mut App| app[&ATTENTION].toggle_expanded(toggle_key.clone()))
            .build(k)
            .key(format!("attention-more-{id}"))
            .pl(0.0)
            .self_start()
    });
    let controls_block = (!is_agent && !controls.is_empty()).then(|| {
        col()
            .key(format!("question-controls-{id}"))
            .w_full()
            .max_w(SIZE_READ)
            .gap(SPACING_2)
            .children(controls)
    });
    let look = (!evidence.is_empty()).then(|| {
        evidence_section(app, place, &ev_key, shown, &evidence, pulls, split_w >= SPLIT_MIN, p)
            .key(format!("question-look-{id}"))
    });
    let answer = answer.map(|a| col().key(answer_key(&id)).w_full().pt(SPACING_1).child(a));
    let body = col()
        .key(format!("question-body-{id}"))
        .w_full()
        .gap(SPACING_2)
        .child(facts.key(format!("question-facts-{id}")))
        .children(words)
        .children(more_button)
        .children(controls_block)
        .children(look)
        .children(answer);
    Unfolded { title, tone, body }
}

#[allow(clippy::type_complexity, clippy::too_many_arguments)]
fn build_item(
    app: &App,
    cx: &Cx<App>,
    ask: &OpenAsk,
    is_page: bool,
    expanded: bool,
    words_w: f32,
    resolve_btn: Option<El>,
    k: &Kit,
    p: &Palette,
) -> (String, Color, El, Option<El>, bool, Vec<El>, Option<El>) {
    let store = &app[&STORE];
    let (info, on) = (ask.ask.info, ask.ask.environment_id);
    let key = (on.to_owned(), info.attention_id.to_string());
    let is_kept = app[&ATTENTION].known.get(&key).is_some_and(|known| known.is_closed);
    let tone = if why_away(store, ask).is_some() {
        p.dim
    } else {
        p.foreground
    };
    let parts = item_parts(app, cx, ask, is_kept, expanded, words_w, k);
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
    let facts = asked_by(
        app,
        asker(ask.group, info, on),
        open_key,
        on,
        false,
        issue,
        resolve_btn,
        k,
    );
    (
        info.summary.to_string(),
        tone,
        facts,
        parts.words,
        parts.words_cut,
        parts.controls,
        parts.answer,
    )
}

#[allow(clippy::type_complexity)]
fn build_agent(
    app: &App,
    cx: &Cx<App>,
    waiting: &Waiting,
    session: &Session,
    k: &Kit,
    p: &Palette,
) -> (String, Color, El, Option<El>, bool, Vec<El>, Option<El>) {
    let key = waiting_key(waiting);
    let known = app[&ATTENTION].known.get(&key);
    let parts = agent::parts(app, cx, session, known, k);
    let facts = asked_by(
        app,
        Some(session),
        parts.open_in_facts,
        session.environment_id(),
        parts.names_agent,
        None,
        None,
        k,
    );
    let body = (!parts.body.is_empty()).then(|| col().w_full().gap(SPACING_2).children(parts.body));
    (parts.line, p.foreground, facts, body, false, vec![], parts.answer)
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
        let owner_click = owner.clone();
        let ev_click = ev.clone();
        let proj_click = project_key.clone();
        let pid_click = project_id.clone();
        let mut inner = row()
            .key(format!("ev-{}", ev.id))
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
                app[&ATTENTION].open_menu(EvidenceMenu {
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

pub(super) fn scroll_section(tx: &mut Tx) {
    tx.scroll_key_to("overview-needs-you", EDGE);
}

pub(super) fn scroll_item(tx: &mut Tx, ask: &AskKey, is_page: bool, to_top: bool) {
    let card_key = format!("overview-ask-{}", ask.1);
    if to_top {
        tx.scroll_key_to(card_key, EDGE);
    } else {
        let viewport = if is_page { "attention-list" } else { "overview" };
        let head_key = format!("ask-{}", ask.1);
        tx.scroll_into_view_in(viewport, card_key);
        tx.scroll_into_view_in(viewport, head_key);
    }
}
