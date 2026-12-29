//! An HTML file as a live page in place of its source, and the comments a person writes on it. The page itself is in
//! crates/page, and what stands over it is drawn here: the page has the pointer until the person presses Comment.
//!
//! Marks and comments are kept while the app runs, and are written nowhere.

mod view;

use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

use rune::{NativeView, TextEdit, Tx, Waker};
use rune_kit::MenuState;
use serde::Deserialize;
use vibest_client::page_files::{PageFiles, folder_of};
use vibest_client::preview::{Content, is_html};
use vibest_client::store::{STORE, Store, doc_review_key};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_page::{Event, Page};
use vibest_state::composer::{Attached, Letter};
use vibest_state::identity::RowId;
use vibest_state::model::Session;
use vibest_state::page_comments::{About, Noted, Shape, message};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::marks::{self, MarkShape, MarkState, PenSample, Tool};
use vibest_ui::messages;
use vibest_ui::theme::Palette;

pub(crate) use self::view::{agents, button, view};
use crate::PAGE;
use crate::preview::Target;

const SCRIPT: &str = include_str!("page.js");

/// Where a comment is on its way.
#[derive(Clone, Debug, PartialEq)]
enum Stage {
    Open,
    Sending,
    /// The agent has it. It began when it was seen at work, or when its last turn is another than this one.
    Working {
        agent: RowId,
        before: Option<String>,
        has_begun: bool,
    },
    Answered,
}

struct Mark {
    number: u32,
    /// What was drawn: from the corner of its element, once that is known.
    drawn: MarkShape,
    /// None until the page said which element it is.
    about: Option<About>,
    /// Where the element is in the visible part now; None when it is gone.
    rect: Option<[f32; 4]>,
    words: String,
    picture: Option<Arc<[u8]>>,
    stage: Stage,
}

/// The comments on one file, and where its page was.
#[derive(Default)]
struct Notes {
    at: [f32; 2],
    marks: Vec<Mark>,
}

/// A page on screen.
struct Live {
    file: PanelFile,
    slot: NativeView,
    page: Page,
    files: PageFiles,
    /// The look and the zoom it has.
    worn: RefCell<Option<Worn>>,
    /// It is there, so that where it is scrolled to is where the person left it.
    is_loaded: bool,
    /// It was there once.
    is_settled: bool,
    problem: Option<String>,
    /// The room of the page without its scroll bars.
    view: Option<[f32; 2]>,
    /// What a press or a drag on the page draws; None while the page has the pointer.
    tool: Option<Tool>,
    /// The element under the pointer.
    over: Option<[f32; 4]>,
    /// The comments that wait for a picture, in the order they were asked for.
    pictured: VecDeque<u32>,
}

/// How the page is drawn: its pictures follow it too.
#[derive(Clone, PartialEq)]
struct Worn {
    palette: Palette,
    is_dark: bool,
    zoom: f32,
    size: [f32; 2],
}

struct Sending {
    key: Key,
    numbers: Vec<u32>,
    agent: RowId,
    before: Option<String>,
    job: Job<Result<(), String>>,
}

/// The machine and the path of a file.
type Key = (Option<String>, String);

#[derive(Default)]
pub(crate) struct Webs {
    waker: Option<Waker>,
    live: HashMap<Target, Live>,
    notes: HashMap<Key, Notes>,
    /// The comment in the field.
    writing: Option<(Target, u32)>,
    words: TextEdit,
    sending: Vec<Sending>,
    /// The menu of the agents, and the page whose bar it hangs on.
    agents: MenuState,
    chooses: Option<Target>,
}

pub(crate) static WEB: Slot<Webs> = Slot::new();

/// What our script says.
#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum Said {
    Over {
        rect: [f32; 4],
    },
    Kept {
        number: u32,
        about: About,
        rect: [f32; 4],
    },
    Places {
        at: [f32; 2],
        /// What is seen of the page, without its scroll bars.
        view: [f32; 2],
        marks: Vec<Placed>,
    },
}

#[derive(Deserialize)]
struct Placed {
    number: u32,
    rect: Option<[f32; 4]>,
}

pub(crate) fn start(app: &mut App, waker: Waker) {
    app[&WEB].waker = Some(waker);
}

fn key(file: &PanelFile) -> Key {
    (file.on.clone(), file.path.clone())
}

/// Whether the file on screen has a page to show beside its source.
pub(crate) fn has_page(app: &App, id: Target) -> bool {
    let preview = id.preview(app);
    let is_html = preview.file().is_some_and(|file| is_html(&file.path));
    is_html && cfg!(target_os = "macos") && matches!(preview.content(), Content::Text { .. })
}

pub(crate) fn is_shown(app: &App, id: Target) -> bool {
    app[&WEB].live.contains_key(&id)
}

/// The file whose page is on screen here.
fn shown(app: &App, id: Target) -> Option<PanelFile> {
    let is_shown = has_page(app, id) && !id.md_source(app);
    id.preview(app).file().filter(|_| is_shown).cloned()
}

/// Follows the files on screen, and takes what the pages, the files and the agents say.
pub(crate) fn poll(app: &mut App, ids: &[Target], tx: &mut Tx) -> bool {
    let mut changed = false;
    if app[&WEB].live.keys().any(|id| !ids.contains(id)) {
        app[&WEB].live.retain(|id, _| ids.contains(id));
        changed = true;
    }
    for id in ids.iter().copied() {
        // What is behind another page stays as it is.
        let is_behind = matches!(id, Target::Page(id) if app[&PAGE].shown(id).is_none());
        if !is_behind {
            changed |= follow(app, id);
        }
        changed |= hear(app, id, tx);
    }
    let webs = &app[&WEB];
    if webs.sending.iter().any(|sending| sending.job.is_ready()) {
        sent(app, tx);
        changed = true;
    }
    changed | follow_agents(app)
}

/// Opens the page of the file on screen, and lets one go that is not there any more.
fn follow(app: &mut App, id: Target) -> bool {
    let wanted = shown(app, id);
    let has = app[&WEB].live.get(&id).map(|live| &live.file);
    if match (&wanted, has) {
        (Some(wanted), Some(has)) => wanted.same(has),
        (None, None) => true,
        _ => false,
    } {
        return false;
    }
    let live = wanted.and_then(|file| {
        let slot = NativeView::new();
        let page = Page::new(&slot, SCRIPT, app[&WEB].waker.clone()?)?;
        page.open(folder_of(&file.path).1);
        Some(Live {
            files: PageFiles::new(&app[&STORE], &file),
            file,
            slot,
            page,
            worn: RefCell::new(None),
            is_loaded: false,
            is_settled: false,
            problem: None,
            view: None,
            tool: None,
            over: None,
            pictured: VecDeque::new(),
        })
    });
    let webs = &mut app[&WEB];
    webs.writing.take_if(|(at, _)| *at == id);
    match live {
        Some(live) => webs.live.insert(id, live),
        None => webs.live.remove(&id),
    };
    true
}

fn hear(app: &mut App, id: Target, tx: &mut Tx) -> bool {
    let has_news = |live: &Live| live.page.has_events() || live.files.has_news();
    if !app[&WEB].live.get(&id).is_some_and(has_news) {
        return false;
    }
    let mut links = vec![];
    {
        let webs = &mut app[&WEB];
        let Some(live) = webs.live.get_mut(&id) else {
            return false;
        };
        for (number, path, bytes) in live.files.take() {
            live.page
                .answer(number, bytes.as_deref().map(|bytes| (path.as_str(), bytes)));
        }
        if live.files.have_changed() {
            live.is_loaded = false;
            live.page.reload();
        }
        let notes = webs.notes.entry(key(&live.file)).or_default();
        for event in live.page.take_events() {
            match event {
                Event::Asked { id, path } => live.files.read(id, path),
                Event::Loaded => live.loaded(notes),
                Event::Said(words) => {
                    if let Ok(said) = serde_json::from_str(&words) {
                        live.hear(said, notes);
                    }
                }
                Event::Link(url) => links.push(url),
                Event::Pictured(bytes) => {
                    let number = live.pictured.pop_front();
                    let mark = notes.marks.iter_mut().find(|mark| Some(mark.number) == number);
                    if let (Some(mark), Some(bytes)) = (mark, bytes) {
                        mark.picture = Some(live.draw_into(mark, bytes).into());
                    }
                }
                Event::Failed(why) => live.problem = Some(why),
            }
        }
    }
    for url in links {
        follow_link(app, id, &url, tx);
    }
    true
}

impl Mark {
    /// The mark where it is in the visible part now; None when its element is gone.
    fn seen(&self) -> Option<marks::Mark> {
        let shape = match (&self.about, self.rect) {
            (None, _) => self.drawn.clone(),
            (Some(_), Some([x, y, ..])) => moved(&self.drawn, [x, y]),
            (Some(_), None) => return None,
        };
        Some(marks::Mark {
            number: self.number as usize,
            shape,
            state: match self.stage {
                Stage::Open => MarkState::Written,
                Stage::Sending | Stage::Working { .. } => MarkState::Working,
                Stage::Answered => MarkState::Answered,
            },
        })
    }
}

fn moved(shape: &MarkShape, [dx, dy]: [f32; 2]) -> MarkShape {
    let by = |[x, y]: [f32; 2]| [x + dx, y + dy];
    match shape {
        MarkShape::Point { at } => MarkShape::Point { at: by(*at) },
        MarkShape::Box { rect: [x, y, w, h] } => MarkShape::Box {
            rect: [x + dx, y + dy, *w, *h],
        },
        MarkShape::Arrow { from, to } => MarkShape::Arrow {
            from: by(*from),
            to: by(*to),
        },
        MarkShape::Pen { samples } => MarkShape::Pen {
            samples: samples
                .iter()
                .map(|sample| PenSample {
                    at: by(sample.at),
                    ..*sample
                })
                .collect(),
        },
    }
}

impl Live {
    /// The picture with the mark in it, or as it is when that fails.
    fn draw_into(&self, mark: &Mark, picture: Vec<u8>) -> Vec<u8> {
        let worn = self.worn.borrow();
        let drawn = worn.as_ref().zip(mark.seen()).and_then(|(worn, mark)| {
            marks::draw_into_viewport_png(&picture, worn.size, &mark, &worn.palette, worn.is_dark).ok()
        });
        drawn.unwrap_or(picture)
    }

    fn loaded(&mut self, notes: &Notes) {
        self.is_loaded = true;
        self.is_settled = true;
        self.over = None;
        let marks = notes.marks.iter().filter_map(|mark| {
            let path = &mark.about.as_ref()?.path;
            Some(serde_json::json!({ "number": mark.number, "path": path }))
        });
        let marks = serde_json::Value::from_iter(marks);
        self.page.run(&format!("vibest.find({marks})"));
        let [x, y] = notes.at;
        if (x, y) != (0.0, 0.0) {
            self.page.run(&format!("vibest.restore({x}, {y})"));
        }
    }

    fn hear(&mut self, said: Said, notes: &mut Notes) {
        match said {
            Said::Over { rect } => self.over = (self.tool == Some(Tool::Point)).then_some(rect),
            Said::Kept { number, about, rect } => {
                let Some(mark) = notes.marks.iter_mut().find(|mark| mark.number == number) else {
                    return;
                };
                mark.drawn = moved(&mark.drawn, [-rect[0], -rect[1]]);
                mark.about = Some(about);
                mark.rect = Some(rect);
                self.pictured.push_back(number);
                self.page.picture();
            }
            Said::Places { at, view, marks } => {
                self.view = Some(view);
                if self.is_loaded {
                    notes.at = at;
                }
                for placed in marks {
                    if let Some(mark) = notes.marks.iter_mut().find(|mark| mark.number == placed.number) {
                        mark.rect = placed.rect;
                    }
                }
            }
        }
    }
}

/// A link to another page of the folder opens that file; one to the web opens in the browser.
fn follow_link(app: &mut App, id: Target, url: &str, tx: &mut Tx) {
    if url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:") {
        return vibest_ui::prose::open_url(app, url, tx);
    }
    let Some(path) = vibest_page::path_of(url) else { return };
    let Some(file) = app[&WEB].live.get(&id).map(|live| live.file.clone()) else {
        return;
    };
    let file = PanelFile {
        path: format!("{}{path}", folder_of(&file.path).0),
        ..file
    };
    app[&STORE].open_item(PanelItem::File(file), false);
}

/// Begins or ends writing comments on the page.
fn toggle(app: &mut App, id: Target) {
    let Some(live) = app[&WEB].live.get_mut(&id) else {
        return;
    };
    live.over = None;
    live.tool = match live.tool {
        Some(_) => None,
        None => Some(Tool::Point),
    };
    if live.tool.is_none() {
        stop_writing(app);
    }
}

/// Puts a mark where the person drew it, and opens the field for it.
fn put(app: &mut App, id: Target, drawn: MarkShape, tx: &mut Tx) {
    keep_writing(app);
    let webs = &mut app[&WEB];
    let Some(live) = webs.live.get_mut(&id) else { return };
    // An arrow means what it points at; the rest what is under it.
    let place = match &drawn {
        MarkShape::Point { at } | MarkShape::Arrow { to: at, .. } => at.to_vec(),
        MarkShape::Box { rect } => rect.to_vec(),
        MarkShape::Pen { .. } => match drawn.bounds() {
            Some(rect) => rect.to_vec(),
            None => return,
        },
    };
    let notes = webs.notes.entry(key(&live.file)).or_default();
    let number = notes.marks.iter().map(|mark| mark.number).max().unwrap_or(0) + 1;
    notes.marks.push(Mark {
        number,
        drawn,
        about: None,
        rect: None,
        words: String::new(),
        picture: None,
        stage: Stage::Open,
    });
    live.over = None;
    live.page
        .run(&format!("vibest.keep({number}, {})", serde_json::json!(place)));
    webs.writing = Some((id, number));
    webs.words = TextEdit::new("");
    tx.focus_when_shown(view::WORDS, false);
}

fn write_on(app: &mut App, id: Target, number: u32, tx: &mut Tx) {
    keep_writing(app);
    let webs = &mut app[&WEB];
    let Some(mark) = webs.mark_mut(id, number) else { return };
    let words = TextEdit::new(mark.words.as_str());
    webs.words = words;
    webs.writing = Some((id, number));
    tx.focus_when_shown(view::WORDS, false);
}

/// Keeps what is in the field. A comment without words is none.
fn keep_writing(app: &mut App) {
    let webs = &mut app[&WEB];
    let Some((id, number)) = webs.writing.take() else {
        return;
    };
    let words = webs.words.text.trim().to_string();
    if words.is_empty() {
        webs.remove(id, number);
    } else if let Some(mark) = webs.mark_mut(id, number).filter(|mark| mark.stage == Stage::Open) {
        mark.words = words;
    }
}

/// Closes the field without keeping what is in it.
fn stop_writing(app: &mut App) {
    let webs = &mut app[&WEB];
    let Some((id, number)) = webs.writing.take() else {
        return;
    };
    if webs.mark_mut(id, number).is_some_and(|mark| mark.words.is_empty()) {
        webs.remove(id, number);
    }
}

impl Webs {
    fn notes(&self, id: Target) -> Option<&Notes> {
        self.notes.get(&key(&self.live.get(&id)?.file))
    }

    fn mark_mut(&mut self, id: Target, number: u32) -> Option<&mut Mark> {
        let notes = self.notes.get_mut(&key(&self.live.get(&id)?.file))?;
        notes.marks.iter_mut().find(|mark| mark.number == number)
    }

    fn remove(&mut self, id: Target, number: u32) {
        let Some(live) = self.live.get(&id) else { return };
        live.page.run(&format!("vibest.forget({number})"));
        if let Some(notes) = self.notes.get_mut(&key(&live.file)) {
            notes.marks.retain(|mark| mark.number != number);
        }
    }
}

/// The agent that gets the comments: the one the person chose, else the one of the conversation beside the page, when it is
/// on the machine of the file, else the one a document has.
fn agent(app: &App, id: Target) -> Option<&Session> {
    let store: &Store = &app[&STORE];
    let file = id.preview(app).file()?;
    let review = doc_review_key(file);
    let of_document = store.document_comment_agent(&review, file);
    if store.review(&review).is_some_and(|review| review.agent.is_some()) {
        return of_document;
    }
    let here = |session: &&Session| of_document.is_none_or(|agent| agent.environment_id() == session.environment_id());
    // Attention has no conversation beside it.
    let beside = store.session().filter(|_| matches!(id, Target::Page(_)));
    beside.filter(here).or(of_document)
}

/// Sends the comments that are open as one ordinary message, with their pictures.
fn send(app: &mut App, id: Target) {
    keep_writing(app);
    let (Some(agent), Content::Text { text, .. }) = (agent(app, id).cloned(), id.preview(app).content()) else {
        return;
    };
    let html = text.clone();
    let webs = &mut app[&WEB];
    let Some(file) = webs.live.get(&id).map(|live| live.file.clone()) else {
        return;
    };
    let Some(notes) = webs.notes.get_mut(&key(&file)) else {
        return;
    };
    let (mut noted, mut files, mut numbers) = (vec![], vec![], vec![]);
    for mark in notes.marks.iter().filter(|mark| mark.stage == Stage::Open) {
        let Some(about) = &mark.about else { continue };
        let picture = mark.picture.clone().map(|bytes| {
            let name = format!("comment-{}.png", mark.number);
            files.push(Attached {
                name: name.clone(),
                bytes,
                path: None,
            });
            name
        });
        noted.push(Noted {
            shape: match mark.drawn {
                MarkShape::Point { .. } => Shape::Point,
                MarkShape::Box { .. } => Shape::Box,
                MarkShape::Arrow { .. } => Shape::Arrow,
                MarkShape::Pen { .. } => Shape::Pen,
            },
            about,
            is_gone: mark.rect.is_none(),
            picture,
            said: &mark.words,
        });
        numbers.push(mark.number);
    }
    if noted.is_empty() {
        return;
    }
    let letter = Letter {
        text: message(&file.path, &html, &noted),
        files,
    };
    for mark in notes.marks.iter_mut().filter(|mark| numbers.contains(&mark.number)) {
        mark.stage = Stage::Sending;
    }
    let row = agent.key();
    let sending = Sending {
        key: key(&file),
        numbers,
        before: app[&STORE].last_turn(&row),
        agent: row,
        job: app[&STORE].send_with_files(&agent, letter),
    };
    app[&WEB].sending.push(sending);
}

/// Takes the answers to what was sent. What did not go is open again.
fn sent(app: &mut App, tx: &mut Tx) {
    let mut problems = vec![];
    let webs = &mut app[&WEB];
    webs.sending.retain_mut(|sending| {
        let Some(answer) = sending.job.take() else { return true };
        let stage = match answer {
            Ok(()) => Stage::Working {
                agent: sending.agent.clone(),
                before: sending.before.take(),
                has_begun: false,
            },
            Err(why) => {
                problems.push(why);
                Stage::Open
            }
        };
        let marks = webs.notes.get_mut(&sending.key).map(|notes| &mut notes.marks);
        for mark in marks
            .into_iter()
            .flatten()
            .filter(|mark| sending.numbers.contains(&mark.number))
        {
            mark.stage = stage.clone();
        }
        false
    });
    for why in problems {
        messages::failed(app, "Couldn't send the comments", why, tx);
    }
}

/// A comment is answered when the agent that has it ended its turn.
fn follow_agents(app: &mut App) -> bool {
    let (webs, store) = (&app[&WEB], &app[&STORE]);
    let mut turned = vec![];
    for (key, notes) in &webs.notes {
        for mark in &notes.marks {
            let Stage::Working {
                agent,
                before,
                has_begun,
            } = &mark.stage
            else {
                continue;
            };
            if store.is_cut_off(agent) {
                continue;
            }
            let is_busy = store.is_busy(agent);
            let begins = *has_begun || is_busy || store.last_turn(agent) != *before;
            let stage = match begins && !is_busy {
                true => Stage::Answered,
                false => Stage::Working {
                    agent: agent.clone(),
                    before: before.clone(),
                    has_begun: begins,
                },
            };
            if stage != mark.stage {
                turned.push((key.clone(), mark.number, stage));
            }
        }
    }
    let changed = !turned.is_empty();
    for (key, number, stage) in turned {
        let marks = app[&WEB].notes.get_mut(&key).map(|notes| &mut notes.marks);
        if let Some(mark) = marks.into_iter().flatten().find(|mark| mark.number == number) {
            mark.stage = stage;
        }
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mark_follows_its_element() {
        let arrow = MarkShape::Arrow {
            from: [10.0, 20.0],
            to: [30.0, 40.0],
        };
        let kept = moved(&arrow, [-5.0, -10.0]);
        assert_eq!(moved(&kept, [5.0, 10.0]), arrow);
        let up = MarkShape::Arrow {
            from: [10.0, 10.0],
            to: [30.0, 30.0],
        };
        assert_eq!(moved(&kept, [5.0, 0.0]), up);
    }

    #[test]
    fn what_the_script_says_is_read() {
        let kept = r##"{"t":"kept","number":1,"about":{"path":"#a","tag":"p","nth":0,"count":2,"text":"One"},"rect":[1,2.5,3,4],"view":[5,6]}"##;
        assert!(matches!(
            serde_json::from_str(kept).unwrap(),
            Said::Kept { number: 1, .. }
        ));
        let places = r#"{"t":"places","at":[0,20],"view":[5,6],"marks":[{"number":1,"rect":null}]}"#;
        assert!(matches!(
            serde_json::from_str(places).unwrap(),
            Said::Places { at: [_, 20.0], .. }
        ));
    }
}
