//! From the first client's chat, apps/vibest-desktop/crates/app/src/ui/chat/request.rs at 3b9d93d4b (desktop/chat-live);
//! changed: Rune's elements, and the pages of the questions are its own.
//!
//! What the agent asks and waits for, on top of the dock: whether a tool may run, questions, or a plan. The answers are
//! the ones the harness offers, in its words and order; the person's own words are written in the field under the card.
//! A yes is always meant: the card has the keyboard only when the person goes there, with Tab from the field or a click.

use std::collections::HashMap;
use std::rc::Rc;

use rune::{Cx, El, Icon, Key, KeyEvent, ScrollSpec, Transition, Tx, col, el, icon, row, spacer, text};
use rune_kit::headless::Dialog;
use rune_kit::markdown::{Block, parse};
use rune_kit::{
    AnsiLog, Button, ButtonVariant, Checkbox, ControlSize, Kit, KitCx as _, RadioGroup, RadioItem, popover,
};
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

use crate::field::{self, DRAFTS};
use crate::line::markdown;
use crate::step::{DIFF_MAX, output, patch};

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
    /// The changed lines of an edit that asks, as Markdown.
    edit: Option<String>,
    /// What else a permission is about, as it is shown.
    detail: AnsiLog,
    /// The lines of a plan as they read; the first is its title.
    plan: Vec<String>,
    /// The question on the page.
    at: usize,
    /// For each question the choices taken, and the person's own words.
    taken: Vec<(Vec<usize>, String)>,
}

pub fn register(app: &mut Builder) {
    app.slot(&CARDS).layer(Layer::Dialog, draw_plan);
}

/// The key of the card, which takes the keyboard.
pub fn key(pane: &str) -> String {
    format!("chat-request-{pane}")
}

/// The key of what Tab goes to from the field: the first choice of a question, else the card, where Enter is a yes.
pub fn entry(app: &App, pane: &str) -> String {
    let card = app[&CARDS].open.get(pane);
    let question = card.and_then(|card| match &card.request.asked {
        Asked::QuestionRequest(asked) => asked.questions.get(card.at),
        _ => None,
    });
    match question.is_some_and(|question| !question.options.is_empty()) {
        true => format!("chat-choice-0-{pane}"),
        false => key(pane),
    }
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
            let to = if card.is_some() {
                key(pane)
            } else {
                field::name("field", pane)
            };
            tx.focus(to, true);
        }
    }
    let is_new = card.is_some();
    cards.open.extend(card.map(|card| (pane.to_owned(), card)));
    if let Some(card) = cards.open.get_mut(pane) {
        card.many = many;
    }
    if let Some(draft) = app[&DRAFTS].by_pane.get_mut(pane).filter(|_| is_new) {
        draft.asked();
    }
    true
}

/// Closes the card of a pane whose conversation is gone.
pub fn let_go(app: &mut App, pane: &str) {
    let cards = &mut app[&CARDS];
    cards.open.remove(pane);
    cards.plan.take_if(|plan| plan == pane);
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
        let own = Some(own.trim()).filter(|own| !own.is_empty());
        // The person's own words take the place of the one choice.
        let taken = taken.iter().filter(|_| question.multiple || own.is_none());
        let labels = taken
            .filter_map(|at| question.options.get(*at))
            .map(|option| option.label.as_str());
        labels.chain(own).map(String::from).collect()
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

/// What the field under the card asks for while its words are the answer; None when the agent takes none.
pub fn takes_words(app: &App, pane: &str) -> Option<&'static str> {
    let card = app[&CARDS].open.get(pane)?;
    if app[&DRAFTS].by_pane.get(pane).is_some_and(|draft| draft.is_message) {
        return None;
    }
    let refuses = || first(app, pane, Effect::Deny).is_some();
    match &card.request.asked {
        Asked::PermissionRequest(_) => refuses().then_some("Or tell the agent what to do instead"),
        Asked::PlanRequest(_) => refuses().then_some("Or say what to change"),
        Asked::QuestionRequest(asked) => {
            let question = asked.questions.get(card.at)?;
            // Some programs take one of the choices only.
            question
                .own_words
                .unwrap_or(true)
                .then_some(match question.options.is_empty() {
                    true => "Your answer",
                    false => "Or in your own words",
                })
        }
    }
}

/// Answers with the words of the field: they go with a no, or answer the question on the page.
pub fn answer(app: &mut App, pane: &str, words: String, tx: &mut Tx) {
    match first(app, pane, Effect::Deny) {
        Some(no) => take(app, pane, &no, Some(words)),
        None => {
            write(app, pane, words);
            go_on(app, pane, tx);
        }
    }
}

/// Puts the person's own words to the question on the page.
fn write(app: &mut App, pane: &str, words: String) {
    let card = app[&CARDS].open.get_mut(pane);
    if let Some((_, own)) = card.and_then(|card| card.taken.get_mut(card.at)) {
        *own = words;
    }
}

fn take(app: &mut App, pane: &str, offer: &Offer, words: Option<String>) {
    let answer = SessionRequestAnswerOption {
        option_id: offer.option_id.clone(),
        text: words,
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
            own.clear();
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

/// The button takes the words in the field along, unless they would take the place of the one choice.
fn press_on(app: &mut App, pane: &str, tx: &mut Tx) {
    let Some(Asked::QuestionRequest(asked)) = asked(app, pane) else {
        return;
    };
    let card = app[&CARDS].open.get(pane);
    let page = card.and_then(|card| asked.questions.get(card.at).zip(card.taken.get(card.at)));
    if page.is_some_and(|(question, (taken, _))| question.multiple || taken.is_empty())
        && let Some(words) = field::take_words(app, pane)
    {
        write(app, pane, words);
    }
    go_on(app, pane, tx);
}

/// Shows another question, and has what was written for it in the field again. The keyboard stays with the card when it
/// is there, also where the button that was pressed goes or is off.
fn turn(app: &mut App, pane: &str, by: isize, tx: &mut Tx) {
    let Some(card) = app[&CARDS].open.get_mut(pane) else {
        return;
    };
    card.at = card.at.saturating_add_signed(by);
    if card.has_keyboard {
        tx.focus(key(pane), tx.by_keys());
    }
    let own = card.taken.get_mut(card.at).map(|(_, own)| std::mem::take(own));
    if let Some(own) = own.filter(|own| !own.is_empty()) {
        field::give_words(app, pane, own);
    }
}

/// Enter takes the narrowest yes, or goes on with the questions. On a button it presses that one.
fn press(app: &mut App, pane: &str, event: &KeyEvent, tx: &mut Tx) -> bool {
    let is_on_card = tx.focused() == Some(key(pane).as_str());
    if event.key != Key::Enter || event.mods != rune::Mods::NONE || !is_on_card {
        return false;
    }
    match first(app, pane, Effect::Allow) {
        Some(yes) => take(app, pane, &yes, None),
        None => press_on(app, pane, tx),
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
    let many = (many > 1).then(|| say(format!("1 of {many}")));
    let who = request.subagent.as_ref().map(|agent| say(format!("{agent} asks")));
    let top = (many.is_some() || who.is_some()).then(|| {
        let top = row().w_full().gap(INLINE_GAP).center_y();
        top.children(many).children(who)
    });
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
                tx.focus(field::name("field", &left), true);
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
        .children(top)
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
        text(title).font(BODY_MEDIUM).color(self.p.foreground).wrap_anywhere()
    }

    /// A path from the session's folder on, as the steps say it.
    fn local<'t>(&self, title: &'t str) -> &'t str {
        let session = self.app[&STORE].session_at(self.pane);
        let path = session.and_then(|session| title.strip_prefix(session.session.directory.as_str()));
        path.and_then(|path| path.strip_prefix('/')).unwrap_or(title)
    }

    fn permission(&self, asked: &SessionPermissionRequest) -> Vec<El> {
        let title = match self.local(&asked.title) {
            "" => &asked.tool_name,
            title => title,
        };
        // The title is whole, also a long path: it wraps.
        let sign = icon(glyph(asked.kind), INLINE_ICON).color(self.p.blocked);
        let head = row()
            .w_full()
            .items_start()
            .gap(INLINE_GAP)
            .child(row().h(BODY.line_height).center_y().child(sign))
            .child(self.title(title).grow(1.0).shrink().min_w(0.0));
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
            // A command without a description is its own title.
            None if asked.detail.is_empty() || asked.detail == asked.title => None,
            None => Some(output(&self.name("asked"), None, &self.card.detail, 0, self.k)),
        };
        [head]
            .into_iter()
            .chain(detail)
            .chain(self.facts(&asked.facts))
            .chain([self.offered(&asked.options, None)])
            .collect()
    }

    fn plan(&self, asked: &SessionPlanRequest) -> Vec<El> {
        let mut lines = self.card.plan.iter().map(String::as_str);
        let title = lines.next().unwrap_or_default();
        let first = lines.take(PLAN_LINES);
        let first = first.map(|line| text(line).font(BODY).color(self.p.muted).truncate());
        let pane = self.pane.to_owned();
        let read = Button::new("Read plan")
            .variant(ButtonVariant::GhostMuted)
            .control_size(ControlSize::Small)
            .on_press(move |app: &mut App| app[&CARDS].plan = Some(pane.clone()))
            .build(self.k)
            .key(self.name("read-plan"));
        [self.title(title), col().w_full().children(first)]
            .into_iter()
            .chain(self.facts(&asked.facts))
            .chain([self.offered(&asked.options, Some(read))])
            .collect()
    }

    /// What else a yes allows, a line each.
    fn facts(&self, facts: &[String]) -> Option<El> {
        let lines = facts
            .iter()
            .map(|fact| text(fact.as_str()).font(META).color(self.p.dim).wrap_anywhere());
        (!facts.is_empty()).then(|| col().w_full().children(lines))
    }

    /// The offers as buttons; the narrowest yes is the solid one, and a no takes the words in the field along.
    fn offered(&self, options: &[Offer], before: Option<El>) -> El {
        let solid = options.iter().position(|offer| offer.effect == Effect::Allow);
        let buttons = options.iter().enumerate().map(|(at, offer)| {
            let (pane, taken) = (self.pane.to_owned(), offer.clone());
            pill(&offer.label, Some(at) == solid)
                .on_press(move |app: &mut App| {
                    let words = (taken.effect == Effect::Deny).then(|| field::take_words(app, &pane));
                    take(app, &pane, &taken, words.flatten());
                })
                .build(self.k)
                .key(self.name(&format!("option-{}", offer.option_id)))
        });
        let row = row().w_full().flex_wrap().gap(INLINE_GAP_TIGHT);
        row.children(before).children(buttons)
    }

    /// The question on the page, with its choices and the way on.
    fn questions(&self, asked: &SessionQuestionRequest) -> Vec<El> {
        let (at, k) = (self.card.at, self.k);
        let Some((question, (taken, _))) = asked.questions.get(at).zip(self.card.taken.get(at)) else {
            return vec![];
        };
        let chosen = self.card.chosen(at, question);
        let is_last = at + 1 == asked.questions.len();
        let header = question.header.as_ref();
        let header = header.map(|header| text(header.as_str()).font(META).color(self.p.muted).key("header"));
        let picks = |choice: usize| {
            let pane = self.pane.to_owned();
            move |app: &mut App| choose(app, &pane, choice)
        };
        let options = question.options.iter().enumerate();
        let has_options = !question.options.is_empty();
        let choices = match question.multiple {
            true => col()
                .key(self.name("choices"))
                .w_full()
                .gap(INLINE_GAP)
                .children(options.map(|(at, option)| {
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
                    let item =
                        RadioItem::new(&option.label, taken.contains(&at)).key(self.name(&format!("choice-{at}")));
                    let item = match &option.description {
                        Some(description) => item.description(description),
                        None => item,
                    };
                    group.item(item.on_select(picks(at)))
                });
                group.gap(INLINE_GAP).label(&question.question).hide_label().build(k)
            }
        };
        let [on, back] = std::array::from_fn(|_| self.pane.to_owned());
        let back = (at > 0).then(|| {
            let back = pill("Back", false).on_press(move |app: &mut App, tx: &mut Tx| turn(app, &back, -1, tx));
            back.build(k).key(self.name("back"))
        });
        let on = pill(if is_last { "Answer" } else { "Next" }, true)
            .disabled(chosen.is_empty() && !field::has_words(self.app, self.pane))
            .on_press(move |app: &mut App, tx: &mut Tx| press_on(app, &on, tx))
            .build(k)
            .key(self.name("next"));
        let many = asked.questions.len();
        let place = (many > 1).then(|| format!("Question {} of {many}", at + 1));
        let place = place.map(|place| text(place).font(META).color(self.p.dim));
        let foot = row().w_full().gap(INLINE_GAP_TIGHT).center_y().children(back).child(on);
        let foot = foot.child(spacer()).children(place).key("foot");
        let question = self.title(&question.question).key("question");
        let choices = has_options.then_some(choices);
        let parts = [header, Some(question), choices, Some(foot)];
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
            card.taken[0] = (vec![1], own.into());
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
