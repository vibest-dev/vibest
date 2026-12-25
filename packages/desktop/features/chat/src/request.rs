//! From the first client's chat, apps/vibest-desktop/crates/app/src/ui/chat/request.rs at 3b9d93d4b (desktop/chat-live);
//! changed: Rune's elements, and the pages of the questions are its own.
//!
//! What the agent asks and waits for, on top of the dock: whether a tool may run, questions, or a plan. The answers are
//! the ones the harness offers, in its words and order. A yes is always meant: the card has the keyboard only when the
//! person goes there, with Tab from the field or a click.

use std::collections::HashMap;
use std::rc::Rc;

use rune::{Cx, El, Icon, Key, KeyEvent, ScrollSpec, TextEdit, Transition, Tx, col, el, icon, row, spacer, text};
use rune_kit::headless::Dialog;
use rune_kit::markdown::{Block, parse};
use rune_kit::{AnsiLog, Checkbox, Kit, KitCx as _, RadioGroup, RadioItem, TextInput, popover};
use vibest_api::types::{
    SessionAsked as Asked, SessionPermissionRequest, SessionPlanRequest, SessionQuestionRequest, SessionRequest,
    SessionRequestAnswer as Answer, SessionRequestAnswerChoices, SessionRequestAnswerChoicesType,
    SessionRequestAnswerOption, SessionRequestAnswerOptionType, SessionRequestOption as Offer,
    SessionRequestOptionEffect as Effect, SessionRequestQuestion as Question, SessionStepKind as Kind,
};
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_ui::parts::{icon_button, pill};
use vibest_ui::style::{
    BODY, BODY_MEDIUM, CARD_INSET_X, HEADING, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use crate::line::markdown;
use crate::step::{DIFF_MAX, output, patch};
use crate::turns::named;

/// The lines of a plan the card shows after its title.
const PLAN_LINES: usize = 3;
const PLAN_WIDTH: f32 = 720.0;
const PLAN_HEIGHT: f32 = 560.0;

static CARDS: Slot<Cards> = Slot::new();

#[derive(Default)]
struct Cards {
    /// The card of each pane whose agent asks something.
    open: HashMap<String, Card>,
    /// The pane whose plan is read.
    plan: Option<String>,
}

/// A request, with what the person chose and wrote for it.
struct Card {
    request: SessionRequest,
    /// How many are open, this one included.
    many: usize,
    has_keyboard: bool,
    /// What the agent should do instead, sent with a no.
    instead: TextEdit,
    /// The changed lines of an edit that asks, as Markdown.
    edit: Option<String>,
    /// What else a permission is about, as it is shown.
    detail: AnsiLog,
    /// The lines of a plan as they read; the first is its title.
    plan: Vec<String>,
    /// The question on the page.
    at: usize,
    /// For each question the choices taken, and the person's own words.
    taken: Vec<(Vec<usize>, TextEdit)>,
}

pub fn register(app: &mut Builder) {
    app.slot(&CARDS).layer(Layer::Dialog, draw_plan);
}

/// The key of the card, which takes the keyboard.
pub fn key(pane: &str) -> String {
    format!("chat-request-{pane}")
}

/// The key of the field under it.
fn field_key(pane: &str) -> String {
    format!("chat-field-{pane}")
}

/// Keeps the card of the oldest request; what was written for one that is gone goes with it.
pub fn follow(app: &mut App, pane: &str, tx: &mut Tx) -> bool {
    let Some(requests) = app[&STORE].chat(pane).map(|chat| &chat.requests) else {
        return false;
    };
    let (many, old) = (requests.len(), app[&CARDS].open.get(pane));
    let is_same = old.map(|card| &card.request.request_id) == requests.first().map(|request| &request.request_id);
    if is_same && old.is_none_or(|card| card.many == many) {
        return false;
    }
    let had_keyboard = old.is_some_and(|card| card.has_keyboard);
    let card = requests
        .first()
        .filter(|_| !is_same)
        .map(|request| Card::new(request.clone()));
    let cards = &mut app[&CARDS];
    if !is_same {
        cards.open.remove(pane);
        cards.plan.take_if(|plan| plan == pane);
        if had_keyboard {
            tx.focus(if card.is_some() { key(pane) } else { field_key(pane) }, true);
        }
    }
    cards.open.extend(card.map(|card| (pane.to_owned(), card)));
    if let Some(card) = cards.open.get_mut(pane) {
        card.many = many;
    }
    true
}

/// Shows the card of this request, for the stories.
pub fn put(app: &mut App, pane: &str, request: SessionRequest, many: usize) {
    let mut card = Card::new(request);
    card.many = many;
    app[&CARDS].open.insert(pane.into(), card);
}

impl Card {
    fn new(request: SessionRequest) -> Self {
        let (mut taken, mut plan) = (vec![], vec![]);
        let (mut edit, mut detail) = (None, AnsiLog::new());
        match &request.asked {
            Asked::PermissionRequest(asked) => {
                if asked.kind == Kind::Edit {
                    edit = edited(&asked.detail);
                }
                detail = AnsiLog::parse(&asked.detail);
            }
            Asked::QuestionRequest(asked) => taken.resize_with(asked.questions.len(), Default::default),
            Asked::PlanRequest(asked) => read(&parse(&asked.plan), &mut plan),
        }
        Self {
            request,
            many: 1,
            has_keyboard: false,
            instead: TextEdit::default(),
            edit,
            detail,
            plan,
            at: 0,
            taken,
        }
    }

    /// The answer to a question; empty while there is none.
    fn chosen(&self, at: usize, question: &Question) -> Vec<String> {
        let Some((taken, own)) = self.taken.get(at) else {
            return vec![];
        };
        let own = Some(own.text.trim()).filter(|own| !own.is_empty());
        // The person's own words take the place of the one choice.
        let taken = taken.iter().filter(|_| question.multiple || own.is_none());
        let labels = taken
            .filter_map(|at| question.options.get(*at))
            .map(|option| option.label.as_str());
        labels.chain(own).map(String::from).collect()
    }
}

/// What a permission is for. A tool that is of no kind we know, such as one of an MCP server, always says its name: the
/// icon does not tell which one it is.
fn heading(kind: Kind, tool: &str, title: &str) -> String {
    match (kind, title) {
        (_, "") => named(tool),
        (Kind::Other, title) => format!("{} · {title}", named(tool)),
        (_, title) => title.into(),
    }
}

/// The changed lines of a patch as a block of Markdown; None for another text. Where they stand in the file is left
/// away: nobody knows it before the edit is done, and vibestd counts them from 1.
fn edited(detail: &str) -> Option<String> {
    patch(detail)?;
    let lines = detail.lines().skip(2).filter(|line| !line.starts_with("@@"));
    let lines = lines.collect::<Vec<_>>().join("\n");
    let mut fence = String::from("```");
    while lines.contains(&fence) {
        fence.push('`');
    }
    Some(format!("{fence}diff\n{lines}\n{fence}"))
}

/// Adds the lines of Markdown as they read, without its marks.
fn read(blocks: &[Block], lines: &mut Vec<String>) {
    // What the kit puts around code in a line.
    const AROUND_CODE: [char; 4] = ['\u{200b}', '\u{202f}', '\u{2066}', '\u{2069}'];
    for block in blocks {
        match block {
            Block::Para(words) | Block::Heading(_, words) => {
                lines.push(words.text.replace(AROUND_CODE, "").replace('\n', " "));
            }
            Block::List { start, items } => {
                for (number, item) in (start.unwrap_or_default()..).zip(items) {
                    let first = lines.len();
                    read(item, lines);
                    let mark = start.map_or("• ".into(), |_| format!("{number}. "));
                    if let Some(line) = lines.get_mut(first) {
                        line.insert_str(0, &mark);
                    }
                }
            }
            Block::Quote(blocks) => read(blocks, lines),
            Block::Code(code) | Block::Diff(code) => lines.extend(code.lines().map(String::from)),
            _ => {}
        }
    }
}

fn asked<'a>(app: &'a App, pane: &str) -> Option<&'a Asked> {
    Some(&app[&CARDS].open.get(pane)?.request.asked)
}

fn offers(asked: &Asked) -> &[Offer] {
    match asked {
        Asked::PermissionRequest(SessionPermissionRequest { options, .. })
        | Asked::PlanRequest(SessionPlanRequest { options, .. }) => options,
        Asked::QuestionRequest(_) => &[],
    }
}

fn reply(app: &mut App, pane: &str, answer: Answer) {
    if let Some(id) = app[&CARDS].open.get(pane).map(|card| card.request.request_id.clone()) {
        app[&STORE].reply(pane, &id, answer);
    }
}

/// Takes an offer. A no takes along what the person wrote instead.
fn take(app: &mut App, pane: &str, offer: &Offer) {
    let instead = app[&CARDS]
        .open
        .get(pane)
        .map(|card| card.instead.text.trim().to_owned());
    let instead = instead.filter(|instead| offer.effect == Effect::Deny && !instead.is_empty());
    let answer = SessionRequestAnswerOption {
        option_id: offer.option_id.clone(),
        text: instead,
        type_: SessionRequestAnswerOptionType::Option,
    };
    reply(app, pane, Answer::Option(answer));
}

/// The first offer that does this.
fn first(app: &App, pane: &str, effect: Effect) -> Option<Offer> {
    let offers = offers(asked(app, pane)?);
    offers.iter().find(|offer| offer.effect == effect).cloned()
}

/// Takes a choice of the question on the page, or gives it back.
fn choose(app: &mut App, pane: &str, choice: usize) {
    let Some(Asked::QuestionRequest(asked)) = asked(app, pane) else {
        return;
    };
    let at = app[&CARDS].open.get(pane).map_or(0, |card| card.at);
    let Some(question) = asked.questions.get(at) else {
        return;
    };
    let is_multiple = question.multiple;
    let card = app[&CARDS].open.get_mut(pane);
    let Some((taken, own)) = card.and_then(|card| card.taken.get_mut(at)) else {
        return;
    };
    match taken.iter().position(|taken| *taken == choice) {
        Some(at) if is_multiple => drop(taken.remove(at)),
        _ if is_multiple => {
            taken.push(choice);
            taken.sort_unstable();
        }
        _ => {
            *taken = vec![choice];
            own.replace_text("");
        }
    }
}

/// Goes to the next question, and sends the answers after the last one.
fn go_on(app: &mut App, pane: &str, tx: &mut Tx) {
    let Some(Asked::QuestionRequest(asked)) = asked(app, pane) else {
        return;
    };
    let Some(card) = app[&CARDS].open.get(pane) else { return };
    let questions = asked.questions.iter().enumerate();
    let mut choices: Vec<_> = questions.map(|(at, question)| card.chosen(at, question)).collect();
    if choices.get(card.at).is_none_or(Vec::is_empty) {
        return;
    }
    if card.at + 1 < choices.len() {
        choices.clear();
        turn(app, pane, 1, tx);
        return;
    }
    let answer = SessionRequestAnswerChoices {
        choices,
        type_: SessionRequestAnswerChoicesType::Choices,
    };
    reply(app, pane, Answer::Choices(answer));
}

/// Shows another question. The keyboard stays with the card, also where the button that was pressed goes or is off.
fn turn(app: &mut App, pane: &str, by: isize, tx: &mut Tx) {
    if let Some(card) = app[&CARDS].open.get_mut(pane) {
        card.at = card.at.saturating_add_signed(by);
        tx.focus(key(pane), tx.by_keys());
    }
}

/// Enter takes the narrowest yes, or goes on with the questions. On a button it presses that one.
fn press(app: &mut App, pane: &str, event: &KeyEvent, tx: &mut Tx) -> bool {
    let is_on_card = tx.focused() == Some(key(pane).as_str());
    if event.key != Key::Enter || event.mods != rune::Mods::NONE || !is_on_card {
        return false;
    }
    match first(app, pane, Effect::Allow) {
        Some(yes) => take(app, pane, &yes),
        None => go_on(app, pane, tx),
    }
    true
}

/// The card of the oldest request, on top of the dock; None when the agent asks nothing.
pub fn card(app: &App, cx: &mut Cx<App>, pane: &str) -> Option<El> {
    let card = app[&CARDS].open.get(pane)?;
    let (request, many) = (&card.request, card.many);
    let k = &cx.kit();
    let p = &k.ext::<Palette>();
    let say = |words: String| text(words).font(META).color(p.muted);
    let top = row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .children((many > 1).then(|| say(format!("1 of {many}"))))
        .children(request.subagent.as_ref().map(|agent| say(format!("{agent} asks"))))
        .child(spacer())
        .child(say(match card.has_keyboard {
            true => "Escape to write".into(),
            false => "Tab to answer".into(),
        }));
    let drawn = Drawn { app, pane, card, k, p };
    let body = match &request.asked {
        Asked::PermissionRequest(asked) => drawn.permission(asked),
        Asked::QuestionRequest(asked) => drawn.questions(asked),
        Asked::PlanRequest(asked) => drawn.plan(asked),
    };
    let [pressed, left, held] = std::array::from_fn(|_| pane.to_owned());
    // The conversation goes on under it.
    let card = popover::raised(k, col(), RADIUS)
        .key(key(pane))
        .label("The agent asks")
        .role("group")
        .focusable(true)
        .focus_on_press()
        .on_key(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| press(app, &pressed, event, tx))
        .on_key_preview(move |_: &mut App, event: &KeyEvent, tx: &mut Tx| {
            let leaves = event.key == Key::Escape;
            if leaves {
                tx.focus(field_key(&left), true);
            }
            leaves
        })
        .on_focus_within_change(move |app: &mut App, has_keyboard, _: &mut Tx| {
            if let Some(card) = app[&CARDS].open.get_mut(&held) {
                card.has_keyboard = has_keyboard;
            }
        })
        .w_full()
        .px(CARD_INSET_X)
        .py(INLINE_GAP)
        .gap(INLINE_GAP)
        .child(top)
        .children(body)
        .transition(motion::fade());
    Some(card)
}

struct Drawn<'a> {
    app: &'a App,
    pane: &'a str,
    card: &'a Card,
    k: &'a Rc<Kit>,
    p: &'a Palette,
}

impl Drawn<'_> {
    fn name(&self, what: &str) -> String {
        format!("chat-{what}-{}", self.pane)
    }

    fn title(&self, title: &str) -> El {
        text(title).font(BODY_MEDIUM).color(self.p.foreground).wrap()
    }

    /// A path from the session's folder on, as the steps say it.
    fn local<'t>(&self, title: &'t str) -> &'t str {
        let session = self.app[&STORE].session_at(self.pane);
        let path = session.and_then(|session| title.strip_prefix(session.session.directory.as_str()));
        path.and_then(|path| path.strip_prefix('/')).unwrap_or(title)
    }

    fn permission(&self, asked: &SessionPermissionRequest) -> Vec<El> {
        let title = heading(asked.kind, &asked.tool_name, self.local(&asked.title));
        // The title is whole, also a long path: it wraps.
        let sign = icon(glyph(asked.kind), INLINE_ICON).color(self.p.blocked);
        let head = row()
            .w_full()
            .items_start()
            .gap(INLINE_GAP)
            .child(row().h(BODY.line_height).center_y().child(sign))
            .child(self.title(&title).grow(1.0).shrink().min_w(0.0));
        let detail = match &self.card.edit {
            Some(edit) => {
                let name = self.name("edit");
                let lines = markdown(self.app, self.pane, &name, edit, self.p.foreground, false, self.k);
                let lines = col()
                    .key(name)
                    .label("The edit")
                    .role("group")
                    .focusable(true)
                    .w_full()
                    .max_h(DIFF_MAX)
                    .scroll(ScrollSpec::default())
                    .child(lines);
                Some(self.k.scroll_bar(lines))
            }
            None if asked.detail.is_empty() => None,
            None => Some(output(&self.name("asked"), None, &self.card.detail, 0, self.k)),
        };
        [head]
            .into_iter()
            .chain(detail)
            .chain(self.facts(&asked.facts))
            .chain([
                self.offered(&asked.options, None),
                self.instead("Or tell the agent what to do instead"),
            ])
            .collect()
    }

    fn plan(&self, asked: &SessionPlanRequest) -> Vec<El> {
        let mut lines = self.card.plan.iter().map(String::as_str);
        let title = lines.next().unwrap_or_default();
        let first = lines.take(PLAN_LINES);
        let first = first.map(|line| text(line).font(BODY).color(self.p.muted).truncate());
        let pane = self.pane.to_owned();
        let read = pill("Read plan", false)
            .on_press(move |app: &mut App| app[&CARDS].plan = Some(pane.clone()))
            .build(self.k)
            .key(self.name("read-plan"));
        [self.title(title), col().w_full().children(first)]
            .into_iter()
            .chain(self.facts(&asked.facts))
            .chain([
                self.offered(&asked.options, Some(read)),
                self.instead("Or say what to change"),
            ])
            .collect()
    }

    /// What else a yes allows, a line each.
    fn facts(&self, facts: &[String]) -> Option<El> {
        let lines = facts
            .iter()
            .map(|fact| text(fact.as_str()).font(META).color(self.p.dim).wrap());
        (!facts.is_empty()).then(|| col().w_full().children(lines))
    }

    /// The offers as buttons; the narrowest yes is the solid one.
    fn offered(&self, options: &[Offer], before: Option<El>) -> El {
        let solid = options.iter().position(|offer| offer.effect == Effect::Allow);
        let buttons = options.iter().enumerate().map(|(at, offer)| {
            let (pane, taken) = (self.pane.to_owned(), offer.clone());
            pill(&offer.label, Some(at) == solid)
                .on_press(move |app: &mut App| take(app, &pane, &taken))
                .build(self.k)
                .key(self.name(&format!("option-{}", offer.option_id)))
        });
        let row = row().w_full().flex_wrap().gap(INLINE_GAP_TIGHT);
        row.children(before).children(buttons)
    }

    /// The line for what the agent should do instead, which goes with a no.
    fn instead(&self, says: &'static str) -> El {
        let [edited, sent] = std::array::from_fn(|_| self.pane.to_owned());
        TextInput::new(&self.card.instead)
            .label(says)
            .placeholder(says)
            .width(None)
            .on_edit_opt(move |app: &mut App| Some(&mut app[&CARDS].open.get_mut(&edited)?.instead))
            .on_submit(move |app: &mut App, _: &mut Tx| {
                let is_empty = app[&CARDS]
                    .open
                    .get(&sent)
                    .is_none_or(|card| card.instead.text.trim().is_empty());
                if let Some(no) = first(app, &sent, Effect::Deny).filter(|_| !is_empty) {
                    take(app, &sent, &no);
                }
            })
            .build(self.k)
            .key(self.name("instead"))
    }

    /// The question on the page, with its choices, a line for the person's own answer, and the way on.
    fn questions(&self, asked: &SessionQuestionRequest) -> Vec<El> {
        let (at, k) = (self.card.at, self.k);
        let Some((question, (taken, own))) = asked.questions.get(at).zip(self.card.taken.get(at)) else {
            return vec![];
        };
        let chosen = self.card.chosen(at, question);
        let is_last = at + 1 == asked.questions.len();
        let header = question.header.as_ref();
        let header = header.map(|header| text(header.as_str()).font(META).color(self.p.muted));
        let picks = |choice: usize| {
            let pane = self.pane.to_owned();
            move |app: &mut App| choose(app, &pane, choice)
        };
        let options = question.options.iter().enumerate();
        let has_options = !question.options.is_empty();
        let choices = match question.multiple {
            true => col().w_full().gap(INLINE_GAP).children(options.map(|(at, option)| {
                let check = Checkbox::new(taken.contains(&at)).label(&option.label).wrap();
                let check = match &option.description {
                    Some(description) => check.description(description),
                    None => check,
                };
                check
                    .on_toggle(picks(at))
                    .build(k)
                    .key(self.name(&format!("choice-{at}")))
            })),
            false => {
                let group = RadioGroup::new().key(self.name("choices"));
                let group = options.fold(group, |group, (at, option)| {
                    let is_on = own.text.trim().is_empty() && taken.contains(&at);
                    let item = RadioItem::new(&option.label, is_on).key(self.name(&format!("choice-{at}")));
                    let item = match &option.description {
                        Some(description) => item.description(description),
                        None => item,
                    };
                    group.item(item.on_select(picks(at)))
                });
                group.gap(INLINE_GAP).label(&question.question).hide_label().build(k)
            }
        };
        let [edited, sent, on, back] = std::array::from_fn(|_| self.pane.to_owned());
        let words = TextInput::new(own)
            .label("Your own answer")
            .placeholder(if has_options {
                "Or in your own words"
            } else {
                "Your answer"
            })
            .width(None)
            .on_edit_opt(move |app: &mut App| {
                let card = app[&CARDS].open.get_mut(&edited)?;
                Some(&mut card.taken.get_mut(card.at)?.1)
            })
            .on_submit(move |app: &mut App, tx: &mut Tx| go_on(app, &sent, tx))
            .build(k)
            .key(self.name(&format!("own-{at}")));
        // Some programs take one of the choices only.
        let words = question.own_words.unwrap_or(true).then_some(words);
        let back = (at > 0).then(|| {
            let back = pill("Back", false).on_press(move |app: &mut App, tx: &mut Tx| turn(app, &back, -1, tx));
            back.build(k).key(self.name("back"))
        });
        let on = pill(if is_last { "Answer" } else { "Next" }, true)
            .disabled(chosen.is_empty())
            .on_press(move |app: &mut App, tx: &mut Tx| go_on(app, &on, tx))
            .build(k)
            .key(self.name("next"));
        let many = asked.questions.len();
        let place = (many > 1).then(|| format!("Question {} of {many}", at + 1));
        let place = place.map(|place| text(place).font(META).color(self.p.dim));
        let foot = row().w_full().gap(INLINE_GAP_TIGHT).center_y().children(back).child(on);
        let foot = foot.child(spacer()).children(place);
        let question = self.title(&question.question);
        let choices = has_options.then_some(choices);
        let parts = [header, Some(question), choices, words, Some(foot)];
        parts.into_iter().flatten().collect()
    }
}

fn close_plan(app: &mut App) {
    app[&CARDS].plan = None;
}

/// The whole plan over the page, as formatted text.
fn draw_plan(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(pane) = &app[&CARDS].plan else { return };
    let Some(Asked::PlanRequest(asked)) = asked(app, pane) else {
        return;
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let window = cx.window_size();
    let (width, height) = (PLAN_WIDTH.min(window.0 * 0.9), PLAN_HEIGHT.min(window.1 * 0.8));
    let head = row()
        .w_full()
        .px(CARD_INSET_X)
        .py(INLINE_GAP)
        .center_y()
        .child(text("Plan").font(HEADING).color(p.foreground))
        .child(spacer())
        .child(
            icon_button(&icons::X, "Close", false)
                .on_press(close_plan)
                .build(&k)
                .key("chat-plan-close"),
        );
    let words = markdown(app, pane, "plan", &asked.plan, p.foreground, false, &k);
    let words = col()
        .w_full()
        .px(2.0 * CARD_INSET_X)
        .pb(2.0 * CARD_INSET_X)
        .child(words);
    let words = col()
        .key("chat-plan-words")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec::default())
        .child(words);
    let sheet = col().size(width, height).child(head).child(k.scroll_bar(words));
    let sheet = popover::raised(&k, sheet, RADIUS).transition(motion::fade().combined(Transition::offset(0.0, -8.0)));
    Dialog::new("chat-plan")
        .open(true)
        .modal(true)
        .label("Plan")
        .scrim(el().fill(k.c.scrim).transition(motion::fade()))
        .layer_box(col().center())
        .on_close(close_plan)
        .content(sheet)
        .build(over);
}

fn glyph(kind: Kind) -> &'static Icon {
    match kind {
        Kind::Command => &icons::TERMINAL,
        Kind::Edit => &icons::SQUARE_PEN,
        Kind::Read => &icons::FILE_TEXT,
        Kind::Search => &icons::SEARCH,
        Kind::Web => &icons::GLOBE,
        Kind::Agent | Kind::Other => &icons::WRENCH,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn own_words_take_the_place_of_the_one_choice_and_go_with_several() {
        let request = |multiple: bool| {
            let options = json!([{ "label": "Yes" }, { "label": "No" }]);
            let question = json!({ "question": "Go on?", "options": options, "multiple": multiple });
            let asked = json!({ "type": "question", "questions": [question] });
            serde_json::from_value::<SessionRequest>(json!({ "requestId": "r", "asked": asked })).unwrap()
        };
        let chosen = |multiple: bool, own: &str| {
            let mut card = Card::new(request(multiple));
            card.taken[0] = (vec![1], TextEdit::new(own));
            let Asked::QuestionRequest(asked) = &card.request.asked else {
                panic!("{:?}", card.request)
            };
            card.chosen(0, &asked.questions[0])
        };
        assert_eq!(chosen(false, " "), ["No"]);
        assert_eq!(chosen(false, "Later"), ["Later"]);
        assert_eq!(chosen(true, "Later"), ["No", "Later"]);
    }

    #[test]
    fn a_permission_says_which_tool_asks() {
        assert_eq!(heading(Kind::Command, "Bash", "Run the tests"), "Run the tests");
        assert_eq!(heading(Kind::Read, "Read", ""), "Read");
        assert_eq!(
            heading(Kind::Other, "mcp__github__create_issue", ""),
            "github: create issue"
        );
        assert_eq!(
            heading(Kind::Other, "mcp__github__search_issues", "retry"),
            "github: search issues · retry"
        );
    }

    #[test]
    fn an_edit_shows_its_lines_without_a_place() {
        let edit = edited("--- /work/a.md\n+++ /work/a.md\n@@ -1,3 +1,3 @@\n ```\n-a\n+b\n ```");
        assert_eq!(edit.as_deref(), Some("````diff\n ```\n-a\n+b\n ```\n````"));
        assert_eq!(edited("the whole new file"), None);
    }

    #[test]
    fn a_plan_reads_without_the_marks_of_markdown() {
        let plan = "# Wait\n\n1. Change `wait()`.\n2. Change **2**\n   to **2000**.\n\n- Done\n\n```ts\nwait(2)\n```";
        let mut lines = vec![];
        read(&parse(plan), &mut lines);
        assert_eq!(
            lines,
            ["Wait", "1. Change wait().", "2. Change 2 to 2000.", "• Done", "wait(2)"]
        );
    }
}
