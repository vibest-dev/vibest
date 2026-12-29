//! From the first client's chat, apps/vibest-desktop/crates/app/src/ui/chat/request.rs at 3b9d93d4b (desktop/chat-live);
//! changed: Rune's elements, and the pages of the questions are its own.
//!
//! What the agent asks and waits for, on top of the dock: whether a tool may run, questions, or a plan. What can be
//! answered is worked out in `vibest_state::asked`; the person's own words are written in the field under the card.
//! A yes is always meant: the card has the keyboard only when the person goes there, with Tab from the field or a click.

use std::collections::HashMap;
use std::rc::Rc;
use vibest_state::identity::Field;

use rune::{Cx, El, Icon, Key, KeyEvent, ScrollSpec, Tx, col, el, icon, row, spacer, text};
use rune_kit::diff;
use rune_kit::headless::Dialog;
use rune_kit::markdown::{Block, parse};
use rune_kit::{AnsiLog, Button, ButtonVariant, Checkbox, Kit, KitCx as _, RadioGroup, RadioItem, popover};
use vibest_api::manual::FormValue;
use vibest_api::types::{SessionForm, SessionPermission, SessionStepKind as Kind};
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::asked::{Ask, Offer, Question, Reply, asked as said, fill, kind_of};
use vibest_ui::parts::{icon_button, pill};
use vibest_ui::prose::{readable, selectable};
use vibest_ui::style::{
    CARD_ROUNDED, INLINE_GAP, RADIUS_XL, SIZE_ICON, SIZE_READ, SPACING_0_5, SPACING_2, SPACING_3, SPACING_4,
    TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use crate::field::{self, DRAFTS};
use crate::line::markdown;
use crate::step::{DIFF_MAX, output, output_inline};

/// The lines of a plan the card shows after its title.
const PLAN_LINES: usize = 3;
const PLAN_HEIGHT: f32 = 560.0;

pub static CARDS: Slot<Cards> = Slot::new();

#[derive(Default)]
pub struct Cards {
    /// The card of each pane whose agent asks something.
    open: HashMap<Field, Card>,
    /// The pane whose plan is read.
    plan: Option<Field>,
}

/// A request, with what the person chose and wrote for it.
struct Card {
    ask: Ask,
    /// The answers that are given with one press.
    offers: Vec<Offer>,
    /// How many are open, this one included.
    many: usize,
    has_keyboard: bool,
    /// The changed lines of an edit that asks, as Markdown.
    edit: Option<String>,
    /// What else a permission is about, as it is shown; nothing where it is an edit.
    detail: AnsiLog,
    /// The lines of a plan as they read; the first is its title.
    plan: Vec<String>,
    /// The question on the page.
    at: usize,
    /// For each question the choices taken, and the person's own words. Those of the question on the page are in the
    /// field.
    taken: Vec<(Vec<usize>, String)>,
    /// The words of the field that went with the answer. They stay there until it went through.
    said: Option<String>,
}

pub fn register(app: &mut Builder) {
    app.slot(&CARDS).layer(Layer::Dialog, draw_plan);
}

/// The key of the card, which takes the keyboard.
pub fn key(pane: &Field) -> String {
    format!("chat-request-{pane}")
}

/// The key of what Tab goes to from the field: the first choice of a question, else the card, where Enter is a yes.
pub fn entry(app: &App, pane: &Field) -> String {
    let card = app[&CARDS].open.get(pane);
    let has_choice = |card: &Card| {
        let questions = card.ask.questions();
        questions
            .get(card.at)
            .is_some_and(|question| !question.options.is_empty())
    };
    match card.is_some_and(has_choice) {
        true => format!("chat-choice-0-{pane}"),
        false => key(pane),
    }
}

/// Keeps the card of the oldest request; what was written for one that is gone goes with it. Whether something changed,
/// and the words of the page Attention for a request that was answered elsewhere.
pub fn follow(app: &mut App, pane: &Field, tx: &mut Tx) -> (bool, Option<String>) {
    let asks = match pane {
        Field::Answer { row } => app[&STORE].still_asked(row),
        Field::Start { .. } => return (false, None),
        Field::Message { row } => app[&STORE].all_asked(row),
    };
    let (many, old) = (asks.len(), app[&CARDS].open.get(pane));
    let is_same = old.map(|card| card.ask.id()) == asks.first().map(Ask::id);
    if is_same && old.is_none_or(|card| card.many == many) {
        return (false, None);
    }
    let is_attention = matches!(pane, Field::Answer { .. });
    // How the answer of this page fared: None when it sent none, or it did not get through.
    let sent = old
        .filter(|_| is_attention)
        .and_then(|old| app[&STORE].replied(pane, old.ask.id()));
    // What becomes of the words is known once the answer has arrived or not.
    if !is_same && sent == Some(false) {
        return (false, None);
    }
    let had_keyboard = old.is_some_and(|card| card.has_keyboard);
    let said = old.filter(|_| !is_same).and_then(|card| card.said.clone());
    let card = asks.first().filter(|_| !is_same).map(|ask| Card::new(ask.clone()));
    // On the page Attention the words are for one request: the next one starts with an empty field.
    let mut lost = None;
    if let Some(old) = old.filter(|_| is_attention && !is_same) {
        let field = app[&DRAFTS]
            .by_pane
            .get(pane)
            .map_or("", |draft| draft.edit.text.as_str());
        lost = old.unsent(field).filter(|_| sent != Some(true));
        app[&DRAFTS].of(pane).write(String::new());
    }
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
    if let Some(draft) = app[&DRAFTS].by_pane.get_mut(pane) {
        if let Some(said) = said {
            draft.answered(&said);
        }
        // What is written on the page Attention is never a message.
        if is_new && !is_attention {
            draft.asked();
        }
    }
    (true, lost)
}

/// Closes the card of a pane whose conversation is gone.
pub fn let_go(app: &mut App, pane: &Field) {
    let cards = &mut app[&CARDS];
    cards.open.remove(pane);
    cards.plan.take_if(|plan| plan == pane);
}

/// Shows the card of this request, for the stories.
pub fn put(app: &mut App, pane: &Field, ask: Ask, many: usize) {
    let mut card = Card::new(ask);
    card.many = many;
    app[&CARDS].open.insert(pane.clone(), card);
}

impl Card {
    fn new(ask: Ask) -> Self {
        let (mut edit, mut detail, mut plan) = (None, AnsiLog::new(), vec![]);
        if let Ask::Permission(asked) = &ask {
            if kind_of(asked) == Kind::Edit {
                edit = edited(&asked.detail);
            }
            if edit.is_none() {
                detail = AnsiLog::parse(&asked.detail);
            }
        }
        if let Some(words) = ask.plan() {
            read(&parse(words), &mut plan);
        }
        Self {
            offers: ask.offers(),
            many: 1,
            has_keyboard: false,
            edit,
            detail,
            plan,
            at: 0,
            taken: vec![Default::default(); ask.questions().len()],
            said: None,
            ask,
        }
    }

    /// What the person wrote for the request, in the order of its questions; `field` holds that of the one on the page.
    fn unsent(&self, field: &str) -> Option<String> {
        let own = self.taken.iter().enumerate();
        let own = own.map(|(at, (_, own))| if at == self.at { field } else { own });
        // A permission has no questions.
        let own = own.chain(self.taken.is_empty().then_some(field));
        let words = own.map(str::trim).filter(|words| !words.is_empty());
        let words = words.collect::<Vec<_>>().join("\n\n");
        (!words.is_empty()).then_some(words)
    }

    /// The offer that the words of the field go with.
    fn with_words(&self) -> Option<&Offer> {
        self.offers.iter().find(|offer| offer.takes_words)
    }

    /// The value for the field of a question; None while there is no answer.
    fn filled(&self, at: usize, question: &Question<'_>) -> Option<(String, FormValue)> {
        let mut chosen = self.chosen(at, question);
        let value = match question.is_multiple {
            true if chosen.is_empty() => None,
            true => Some(FormValue::Strings(chosen)),
            false => chosen.pop().map(FormValue::String),
        };
        Some((question.key.into(), value?))
    }

    /// The answer to a question; empty while there is none.
    fn chosen(&self, at: usize, question: &Question<'_>) -> Vec<String> {
        let Some((taken, own)) = self.taken.get(at) else {
            return vec![];
        };
        let own = Some(own.trim()).filter(|own| !own.is_empty());
        // Of one choice and the person's own words the last one counts: the choice is given back when they write.
        let own = own.filter(|_| question.is_multiple || taken.is_empty());
        let values = taken
            .iter()
            .filter_map(|at| question.options.get(*at))
            .map(|option| option.value.as_str());
        values.chain(own).map(String::from).collect()
    }

    /// The answers to all questions; None while the one on the page has none.
    fn answers(&self) -> Option<Vec<(String, FormValue)>> {
        let questions = self.ask.questions();
        self.filled(self.at, questions.get(self.at)?)?;
        let filled = questions.iter().enumerate();
        Some(filled.filter_map(|(at, question)| self.filled(at, question)).collect())
    }

    /// Puts the person's own words to the question on the page.
    fn keep(&mut self, words: Option<String>) {
        if let Some((words, (_, own))) = words.zip(self.taken.get_mut(self.at)) {
            *own = words;
        }
    }

    /// Hears that the person writes an answer: it takes the place of the one choice.
    fn wrote(&mut self) {
        let questions = self.ask.questions();
        let is_one = questions.get(self.at).is_some_and(|question| !question.is_multiple);
        if let Some((taken, _)) = self.taken.get_mut(self.at).filter(|_| is_one) {
            taken.clear();
        }
    }

    /// Takes a choice of the question on the page, or gives it back.
    fn choose(&mut self, choice: usize) {
        let questions = self.ask.questions();
        let is_multiple = questions.get(self.at).is_some_and(|question| question.is_multiple);
        let Some((taken, _)) = self.taken.get_mut(self.at) else {
            return;
        };
        match taken.iter().position(|taken| *taken == choice) {
            Some(at) if is_multiple => drop(taken.remove(at)),
            _ if is_multiple => {
                taken.push(choice);
                taken.sort_unstable();
            }
            _ => *taken = vec![choice],
        }
    }
}

/// The changed lines of a patch as a block of Markdown; None for another text. Where they stand in the file is left
/// away: nobody knows it before the edit is done, and vibestd counts them from 1.
fn edited(detail: &str) -> Option<String> {
    let has_lines = diff::parse(detail).iter().any(|file| !file.hunks.is_empty());
    if !has_lines {
        return None;
    }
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

/// Sends an answer, with which these words of the field went.
fn reply(app: &mut App, pane: &Field, reply: Reply, said: Option<String>) {
    if let Some(card) = app[&CARDS].open.get_mut(pane) {
        card.said = said;
        let id = card.ask.id().to_owned();
        app[&STORE].reply(pane, &id, reply);
    }
}

/// What the field under the card asks for while its words are the answer; None when the agent takes none.
pub fn takes_words(app: &App, pane: &Field) -> Option<&'static str> {
    let card = app[&CARDS].open.get(pane)?;
    if app[&DRAFTS].by_pane.get(pane).is_some_and(|draft| draft.is_message) {
        return None;
    }
    let questions = card.ask.questions();
    let Some(question) = questions.get(card.at) else {
        return card.with_words().map(|_| match card.ask.plan() {
            Some(_) => "Or say what to change",
            None if matches!(pane, Field::Answer { .. }) => "What should it do instead?",
            None => "Or tell the agent what to do instead",
        });
    };
    // Some programs take one of the choices only.
    question.takes_words.then_some(match question.options.is_empty() {
        true => "Your answer",
        false => "Or in your own words",
    })
}

/// Answers with the words of the field: they go with a no, or answer the question on the page.
pub fn answer(app: &mut App, pane: &Field, tx: &mut Tx) {
    let card = app[&CARDS].open.get(pane);
    match card.and_then(Card::with_words).cloned() {
        Some(no) => give(app, pane, &no),
        None => go_on(app, pane, tx),
    }
}

/// Gives an answer that is there to press, with the words of the field where it takes them.
fn give(app: &mut App, pane: &Field, offer: &Offer) {
    let said = field::words(app, pane).filter(|_| offer.takes_words);
    reply(app, pane, offer.reply(said.clone()), said);
}

/// Hears that there are words in the field for the question on the page.
pub fn wrote(app: &mut App, pane: &Field) {
    if let Some(card) = app[&CARDS].open.get_mut(pane) {
        card.wrote();
    }
}

/// Goes to the next question, and sends the answers after the last one.
fn go_on(app: &mut App, pane: &Field, tx: &mut Tx) {
    let words = field::take_words(app, pane);
    let Some(card) = app[&CARDS].open.get_mut(pane) else {
        return;
    };
    card.keep(words);
    let is_last = card.at + 1 == card.taken.len();
    match card.answers() {
        Some(answers) if is_last => {
            show_words(app, pane);
            let said = field::words(app, pane);
            reply(app, pane, fill(answers), said);
        }
        Some(_) => turn(app, pane, 1, tx),
        None => {}
    }
}

/// Shows another question. Each keeps its own words. The keyboard stays with the card when it is there, also where the
/// button that was pressed goes or is off.
fn turn(app: &mut App, pane: &Field, by: isize, tx: &mut Tx) {
    let words = field::take_words(app, pane);
    let Some(card) = app[&CARDS].open.get_mut(pane) else {
        return;
    };
    card.keep(words);
    card.at = card.at.saturating_add_signed(by);
    if card.has_keyboard {
        tx.focus(key(pane), tx.by_keys());
    }
    tx.scroll_to_y(key(pane), 0.0);
    // What is still in the field answers no question.
    app[&DRAFTS].of(pane).asked();
    show_words(app, pane);
}

/// Has what was written for the question on the page in the field again, unless a message is there.
fn show_words(app: &mut App, pane: &Field) {
    if !app[&DRAFTS].of(pane).is_empty() {
        return;
    }
    let card = app[&CARDS].open.get_mut(pane);
    if let Some((_, own)) = card.and_then(|card| card.taken.get_mut(card.at)) {
        let own = std::mem::take(own);
        app[&DRAFTS].of(pane).write(own);
    }
}

/// Enter takes the narrowest yes, or goes on with the questions. On a button it presses that one.
fn press(app: &mut App, pane: &Field, event: &KeyEvent, tx: &mut Tx) -> bool {
    let is_on_card = tx.focused() == Some(key(pane).as_str());
    if event.key != Key::Enter || event.mods != rune::Mods::NONE || !is_on_card {
        return false;
    }
    let card = app[&CARDS].open.get(pane);
    // On the page Attention a plan is answered by a press of one of its buttons only.
    if matches!(pane, Field::Answer { .. }) && card.is_some_and(|card| card.ask.plan().is_some()) {
        return false;
    }
    let mut offers = card.into_iter().flat_map(|card| &card.offers);
    match offers.find(|offer| offer.is_narrowest).cloned() {
        Some(yes) => give(app, pane, &yes),
        None => go_on(app, pane, tx),
    }
    true
}

/// A choice and under it what it means. The kit draws the first on one line and the other on lines of 11.
fn explained(choice: &str, about: &str, p: &Palette) -> El {
    let choice = text(choice).font(TEXT_SM).color(p.foreground).wrap();
    let about = (!about.is_empty()).then(|| text(about).font(TEXT_XS).color(p.muted_foreground).wrap());
    col().gap(SPACING_0_5).child(choice).children(about)
}

/// The card of the oldest request, on top of the dock; None when the agent asks nothing.
/// `field` is where the answer is written, when the card has it over its buttons rather than under it.
pub fn card(app: &App, cx: &Cx<App>, pane: &Field, field: Option<El>) -> Option<El> {
    card_in(app, cx, pane, field, true)
}

/// Same as [`card`]; `framed` puts it in a raised scrollable box, while inline cards in Overview flow with the page.
pub fn card_in(app: &App, cx: &Cx<App>, pane: &Field, field: Option<El>, framed: bool) -> Option<El> {
    let card = app[&CARDS].open.get(pane)?;
    let many = card.many;
    let k = &cx.kit();
    let p = &k.ext::<Palette>();
    let say = |words: String| text(words).font(TEXT_XS).color(p.muted_foreground);
    let many = (many > 1).then(|| say(format!("1 of {many}")));
    let who = card.ask.subagent().map(|agent| say(format!("{agent} asks")));
    let top = (many.is_some() || who.is_some()).then(|| {
        let top = row().w_full().gap(INLINE_GAP).center_y();
        top.children(many).children(who)
    });
    let drawn = Drawn {
        app,
        pane,
        card,
        framed,
        k,
        p,
    };
    let mut body = match &card.ask {
        Ask::Permission(asked) => drawn.permission(asked),
        Ask::Form(form) if card.ask.plan().is_some() => drawn.plan(form),
        Ask::Form(_) => drawn.questions(),
    };
    let buttons = body.pop();
    let [pressed, left, held, clicked] = std::array::from_fn(|_| pane.to_owned());
    // Its text can be selected, and a click on that gives the card the keyboard all the same.
    let body = readable(col().w_full().gap(INLINE_GAP).children(top).children(body))
        .key(format!("chat-asked-{pane}"))
        .label("The agent asks")
        .on_background_press(move |_: &mut App, tx: &mut Tx| tx.focus(key(&clicked), tx.by_keys()));
    let box_el = if framed {
        popover::raised(k, col(), CARD_ROUNDED)
            .shrink()
            .min_h(0.0)
            .scroll(ScrollSpec::default())
            .px(SPACING_3)
            .py(SPACING_2)
    } else {
        col()
    };
    let card = box_el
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
        .gap(INLINE_GAP)
        .child(body)
        .children(field)
        .children(buttons)
        .transition(motion::fade());
    Some(card)
}

struct Drawn<'a> {
    app: &'a App,
    pane: &'a Field,
    card: &'a Card,
    framed: bool,
    k: &'a Rc<Kit>,
    p: &'a Palette,
}

impl Drawn<'_> {
    fn name(&self, what: &str) -> String {
        format!("chat-{what}-{}", self.pane)
    }

    fn title(&self, title: &str) -> El {
        text(title)
            .font(TEXT_SM_MEDIUM)
            .color(self.p.foreground)
            .wrap_anywhere()
    }

    /// A path from the session's folder on, as the steps say it.
    fn local<'t>(&self, title: &'t str) -> &'t str {
        let session = self.pane.row().and_then(|row| self.app[&STORE].session_at(row));
        let path = session.and_then(|session| title.strip_prefix(session.session.directory.as_str()));
        path.and_then(|path| path.strip_prefix('/')).unwrap_or(title)
    }

    fn permission(&self, asked: &SessionPermission) -> Vec<El> {
        let title = match self.local(&asked.title) {
            "" => &asked.action,
            title => title,
        };
        let title = self.not_said_above(asked, title);
        // The title is whole, also a long path: it wraps.
        let sign = icon(glyph(kind_of(asked)), SIZE_ICON).color(self.p.blocked);
        let head = row()
            .w_full()
            .items_start()
            .gap(INLINE_GAP)
            .child(row().h(TEXT_SM.line_height).center_y().child(sign))
            .child(self.title(title).grow(1.0).shrink().min_w(0.0));
        let head = (!title.is_empty()).then_some(head);
        let detail = match &self.card.edit {
            Some(edit) => {
                let name = self.name("edit");
                let Some(row_id) = self.pane.row() else {
                    return head.into_iter().collect();
                };
                let key = format!("edit-{}", asked.id);
                let lines = markdown(self.app, row_id, &key, edit, false, self.k).build(self.k);
                let lines = col().key(name).label("The edit").role("group").w_full().child(lines);
                Some(if self.framed {
                    self.k
                        .scroll_bar(lines.focusable(true).max_h(DIFF_MAX).scroll(ScrollSpec::default()))
                } else {
                    lines
                })
            }
            // A command without a description is its own title.
            None if asked.detail.is_empty() || asked.detail == asked.title => None,
            None if self.framed => Some(output(&self.name("asked"), &self.card.detail, self.k)),
            None => Some(output_inline(&self.name("asked"), &self.card.detail, self.k)),
        };
        head.into_iter()
            .chain(detail)
            .chain(self.facts(&asked.facts))
            .chain([self.offered(None)])
            .collect()
    }

    /// The title without the name of a tool that the headline of the page Attention has said, over the card.
    fn not_said_above<'t>(&self, asked: &SessionPermission, title: &'t str) -> &'t str {
        let session = match self.pane {
            Field::Answer { row } => self.app[&STORE].session_at(row),
            _ => None,
        };
        let Some(session) = session.filter(|_| kind_of(asked) == Kind::Other) else {
            return title;
        };
        let line = said(session, Some(&self.card.ask)).line;
        match title.split_once(" · ") {
            Some((name, rest)) if line.ends_with(name) => rest,
            None if line.ends_with(title) => "",
            _ => title,
        }
    }

    fn plan(&self, form: &SessionForm) -> Vec<El> {
        let mut lines = self.card.plan.iter().map(String::as_str);
        let title = lines.next().unwrap_or_default();
        let first = lines.take(PLAN_LINES);
        let first = first.map(|line| text(line).font(TEXT_SM).color(self.p.muted_foreground).truncate());
        let pane = self.pane.to_owned();
        let read = Button::new("Read plan")
            .control_size(rune_kit::ControlSize::Small)
            .variant(ButtonVariant::GhostMuted)
            .on_press(move |app: &mut App| app[&CARDS].plan = Some(pane.clone()))
            .build(self.k)
            .key(self.name("read-plan"))
            .pl(0.0);
        [self.title(title), col().w_full().children(first)]
            .into_iter()
            .chain(self.facts(&form.facts))
            // The words of the first button, which has no frame, stand under the words above it.
            .chain([self.offered(Some(read))])
            .collect()
    }

    /// What else a yes allows, a line each.
    fn facts(&self, facts: &[String]) -> Option<El> {
        let lines = facts.iter().map(|fact| {
            text(fact.as_str())
                .font(TEXT_XS)
                .color(self.p.muted_foreground)
                .wrap_anywhere()
        });
        (!facts.is_empty()).then(|| col().w_full().children(lines))
    }

    /// The offers as buttons; the narrowest yes is the solid one, and a no takes the words in the field along.
    fn offered(&self, before: Option<El>) -> El {
        let buttons = self.card.offers.iter().map(|offer| {
            let (pane, taken) = (self.pane.to_owned(), offer.clone());
            pill(&offer.label, offer.is_narrowest)
                .on_press(move |app: &mut App| give(app, &pane, &taken))
                .build(self.k)
                .key(self.name(&format!("option-{}", offer.id)))
        });
        let row = row().w_full().flex_wrap().gap(INLINE_GAP);
        row.children(before).children(buttons)
    }

    /// The question on the page, with its choices and the way on.
    fn questions(&self) -> Vec<El> {
        let (at, k) = (self.card.at, self.k);
        let questions = self.card.ask.questions();
        let Some((question, (taken, _))) = questions.get(at).zip(self.card.taken.get(at)) else {
            return vec![];
        };
        let chosen = self.card.chosen(at, question);
        let many = questions.len();
        let muted = self.p.muted_foreground;
        let header = question.header;
        let header = header.map(|words| text(words).font(TEXT_XS_MEDIUM).color(muted).key("header"));
        let picks = |choice: usize| {
            let pane = self.pane.to_owned();
            move |app: &mut App| {
                if let Some(card) = app[&CARDS].open.get_mut(&pane) {
                    card.choose(choice);
                }
            }
        };
        let options = question.options.iter().enumerate();
        let has_options = !question.options.is_empty();
        let choices = match question.is_multiple {
            true => col()
                .key(self.name("choices"))
                .w_full()
                .gap(INLINE_GAP)
                .children(options.map(|(at, option)| {
                    let about = option.description.as_deref().unwrap_or_default();
                    Checkbox::new(taken.contains(&at))
                        .label(&option.label)
                        .description(about)
                        .content(explained(&option.label, about, self.p))
                        .wrap()
                        .on_toggle(picks(at))
                        .build(k)
                        .key(self.name(&format!("choice-{at}")))
                })),
            false => {
                let group = RadioGroup::new().key(self.name("choices"));
                let group = options.fold(group, |group, (at, option)| {
                    let item =
                        RadioItem::new(&option.label, taken.contains(&at)).key(self.name(&format!("choice-{at}")));
                    let about = option.description.as_deref().unwrap_or_default();
                    let item = item.description(about).content(explained(&option.label, about, self.p));
                    group.item(item.on_select(picks(at)))
                });
                group.gap(INLINE_GAP).label(question.words).hide_label().build(k)
            }
        };
        let [on, back] = std::array::from_fn(|_| self.pane.to_owned());
        let back = (at > 0).then(|| {
            let back = pill("Back", false).on_press(move |app: &mut App, tx: &mut Tx| turn(app, &back, -1, tx));
            back.build(k).key(self.name("back"))
        });
        let on = pill(if at + 1 == many { "Answer" } else { "Next" }, true)
            .disabled(chosen.is_empty() && field::words(self.app, self.pane).is_none())
            .on_press(move |app: &mut App, tx: &mut Tx| go_on(app, &on, tx))
            .build(k)
            .key(self.name("next"));
        let place = (many > 1).then(|| format!("Question {} of {many}", at + 1));
        let place = place.map(|place| text(place).font(TEXT_XS).color(self.p.muted_foreground));
        let foot = row().w_full().gap(INLINE_GAP).center_y().children(back).child(on);
        let foot = foot.child(spacer()).children(place).key("foot");
        let question = self.title(question.words).key("question");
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
    let Some(card) = app[&CARDS].open.get(pane) else { return };
    let Some(plan) = card.ask.plan() else { return };
    let ask_id = card.ask.id();
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let window = cx.window_size();
    let (width, height) = (SIZE_READ.min(window.0 * 0.9), PLAN_HEIGHT.min(window.1 * 0.8));
    let head = row()
        .w_full()
        .pl(SPACING_4)
        .pr(SPACING_3)
        .py(SPACING_3)
        .center_y()
        .child(text("Plan").font(TEXT_BASE_SEMIBOLD).color(p.foreground))
        .child(spacer())
        .child(
            icon_button(&icons::X, "Close", false)
                .on_press(close_plan)
                .build(&k)
                .key("chat-plan-close"),
        );
    let Some(row_id) = pane.row() else { return };
    let words = selectable(markdown(app, row_id, &format!("plan-{ask_id}"), plan, false, &k).build(&k));
    let words = col().w_full().px(SPACING_4).pb(SPACING_4).child(words);
    let words = col()
        .key("chat-plan-words")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec::default())
        .child(words);
    let sheet = col().size(width, height).child(head).child(k.scroll_bar(words));
    let sheet = popover::raised(&k, sheet, RADIUS_XL).transition(motion::sheet());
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
mod tests;
