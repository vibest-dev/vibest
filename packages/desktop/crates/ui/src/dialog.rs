//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/confirm.rs at 1761c6f50; changed: drawn with
//! the dialog of Rune's kit that has no look of its own, and the question is state.
//!
//! Dialogs, and the questions the person answers in one before something is done.

use rune::{Color, Cx, El, TextEdit, TextStyle, Tx, col, el, row, text};
use rune_kit::{Button, ButtonVariant, ControlSize, KitCx as _, TextInput, headless, popover};
use vibest_kernel::{App, Slot};

use crate::motion;
use crate::parts::{danger, solid};
use crate::style::{
    BORDER_LINE, DIALOG_FOOTER_GAP, DIALOG_FOOTER_PADDING_X, DIALOG_FOOTER_PADDING_Y, DIALOG_POPUP_PADDING,
    DIALOG_POPUP_ROUNDED, DIALOG_POPUP_SMALL_WIDTH, DIALOG_POPUP_TITLE, DIALOG_POPUP_TOP, DIALOG_POPUP_WIDTH,
    INLINE_GAP, OPACITY_DIALOG_FOOTER, SPACING_4, TEXT_SM,
};
use crate::theme::Palette;

/// What asks the person something over the window.
pub struct Dialog<'a> {
    /// Its key. That of the button `no` is this one with `-no`.
    pub key: &'static str,
    pub title: &'a str,
    /// A sentence under the title.
    pub words: Option<&'a str>,
    /// What stands between them and the buttons.
    pub parts: Vec<El>,
    /// The button that does what the dialog is for, unless its parts do.
    pub yes: Option<El>,
    /// The button that closes it, such as "Cancel". Without one the person cannot close it.
    pub no: Option<&'a str>,
    /// Whether a press beside it leaves it open.
    pub is_alert: bool,
    /// What the button `no` and Escape do.
    pub close: fn(&mut App),
}

/// How wide and how high what opens over the window can be, so that all of it is in the window.
pub(crate) fn room(cx: &Cx<App>) -> (f32, f32) {
    let (width, height) = cx.window_size();
    (width - 2.0 * SPACING_4, height - DIALOG_POPUP_TOP - SPACING_4)
}

impl Dialog<'_> {
    /// In a low window what stands above the buttons scrolls.
    pub fn draw(self, cx: &Cx<App>, over: &mut Vec<El>) {
        self.draw_with_width(DIALOG_POPUP_WIDTH, cx, over);
    }

    fn draw_with_width(self, max_width: f32, cx: &Cx<App>, over: &mut Vec<El>) {
        let k = &cx.kit();
        let p = k.ext::<Palette>();
        let (key, close) = (self.key, self.close);
        let (width, height) = room(cx);
        let line =
            |words: &str, style: TextStyle, tone: Color| text(words).font(style).color(tone).wrap_anywhere().w_full();
        let words = self.words.map(|words| line(words, TEXT_SM, p.muted_foreground));
        let title = line(self.title, DIALOG_POPUP_TITLE, p.foreground);
        let no = self.no.map(|no| {
            let no = large(no).variant(ButtonVariant::Ghost).on_press(close);
            let no = no.build(k).key(format!("{key}-no"));
            // The keyboard starts on a button when there is only this one.
            if self.yes.is_none() { no.autofocus() } else { no }
        });
        let has_buttons = no.is_some() || self.yes.is_some();
        let buttons =
            has_buttons.then(|| footer(None, no.into_iter().chain(self.yes), &p).key(format!("{key}-buttons")));
        let body = col()
            .w_full()
            .padding(DIALOG_POPUP_PADDING)
            .gap(SPACING_4)
            .child(col().w_full().gap(INLINE_GAP).child(title).children(words))
            .children(self.parts);
        let sheet = col()
            .w(max_width.min(width))
            .max_h(height)
            .child(popover::fit_scroll(body))
            .children(buttons);
        let sheet = popover::raised(k, sheet, DIALOG_POPUP_ROUNDED).transition(motion::sheet());
        let dialog = match self.is_alert {
            true => headless::Dialog::alert(key),
            false => headless::Dialog::new(key),
        };
        dialog
            .open(true)
            .label(self.title)
            .scrim(el().fill(k.c.scrim).transition(motion::fade()))
            .layer_box(col().items_center().pt(DIALOG_POPUP_TOP))
            .on_close(close)
            .close_disabled(self.no.is_none())
            .content(sheet)
            .build(over);
    }
}

/// The bottom band of a dialog, from edge to edge, with a line above and muted ground.
/// `lead` stays on the left when present; `actions` sit at the right.
pub fn footer(lead: Option<El>, actions: impl IntoIterator<Item = El>, p: &Palette) -> El {
    let fill = p.muted.alpha(p.muted.a * OPACITY_DIALOG_FOOTER);
    let band = row()
        .w_full()
        .px(DIALOG_FOOTER_PADDING_X)
        .py(DIALOG_FOOTER_PADDING_Y)
        .gap(DIALOG_FOOTER_GAP)
        .center_y()
        .border_sides([BORDER_LINE, 0.0, 0.0, 0.0], p.border)
        .fill(fill)
        .corners([0.0, 0.0, DIALOG_POPUP_ROUNDED, DIALOG_POPUP_ROUNDED]);
    match lead {
        Some(lead) => band
            .child(lead)
            .child(el().grow(1.0).shrink().min_w(0.0))
            .children(actions),
        None => band.justify_end().children(actions),
    }
}

/// A button of a dialog, before its kind.
pub fn large(label: &str) -> Button {
    Button::new(label).control_size(ControlSize::ExtraLarge)
}

type Answer = Box<dyn FnOnce(&mut App, String, &mut Tx)>;

/// What the person is asked.
pub(crate) struct Asked {
    title: String,
    text: Option<String>,
    /// The name being typed, in a question for one.
    name: Option<TextEdit>,
    placeholder: Option<String>,
    requires_name: bool,
    yes: &'static str,
    /// Whether that ends or deletes something.
    ends: bool,
    answer: Answer,
}

impl Asked {
    fn is_empty(&self) -> bool {
        self.requires_name && self.name.as_ref().is_some_and(|name| name.text.trim().is_empty())
    }
}

pub(crate) static ASKED: Slot<Option<Asked>> = Slot::new();

/// Asks before something is ended or deleted. `yes` names what happens then, such as "Stop"; Cancel and Escape do
/// nothing.
pub fn confirm(
    app: &mut App,
    title: impl Into<String>,
    words: impl Into<String>,
    yes: &'static str,
    on_yes: impl FnOnce(&mut App, &mut Tx) + 'static,
) {
    ask(app, true, title.into(), words.into(), yes, on_yes);
}

/// Asks before something else that is not easily undone, such as a merge.
pub fn ask_first(
    app: &mut App,
    title: impl Into<String>,
    words: impl Into<String>,
    yes: &'static str,
    on_yes: impl FnOnce(&mut App, &mut Tx) + 'static,
) {
    ask(app, false, title.into(), words.into(), yes, on_yes);
}

fn ask(
    app: &mut App,
    ends: bool,
    title: String,
    words: String,
    yes: &'static str,
    on_yes: impl FnOnce(&mut App, &mut Tx) + 'static,
) {
    app[&ASKED] = Some(Asked {
        title,
        text: Some(words),
        name: None,
        placeholder: None,
        requires_name: false,
        yes,
        ends,
        answer: Box::new(|app, _, tx| on_yes(app, tx)),
    });
}

/// Asks for a name, starting with the present one. An empty one is given back too: it takes the name away.
pub fn rename(
    app: &mut App,
    title: impl Into<String>,
    name: impl Into<String>,
    on_name: impl FnOnce(&mut App, String, &mut Tx) + 'static,
) {
    app[&ASKED] = Some(Asked {
        title: title.into(),
        text: None,
        name: Some(TextEdit::new(name)),
        placeholder: None,
        requires_name: false,
        yes: "Rename",
        ends: false,
        answer: Box::new(on_name),
    });
}

/// Asks for the name of something new. Without one nothing is made.
pub fn create(
    app: &mut App,
    title: impl Into<String>,
    placeholder: impl Into<String>,
    on_name: impl FnOnce(&mut App, String, &mut Tx) + 'static,
) {
    app[&ASKED] = Some(Asked {
        title: title.into(),
        text: None,
        name: Some(TextEdit::default()),
        placeholder: Some(placeholder.into()),
        requires_name: true,
        yes: "Create",
        ends: false,
        answer: Box::new(|app, name, tx| {
            if !name.is_empty() {
                on_name(app, name, tx);
            }
        }),
    });
}

/// Closes a question before its answer is carried out, so that the keyboard is back where it was.
fn answer(app: &mut App, tx: &mut Tx) {
    if app[&ASKED].as_ref().is_some_and(Asked::is_empty) {
        return;
    }
    if let Some(asked) = app[&ASKED].take() {
        let name = asked.name.map(|name| name.text.trim().to_string());
        (asked.answer)(app, name.unwrap_or_default(), tx);
    }
}

fn cancel(app: &mut App) {
    app[&ASKED] = None;
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(asked) = &app[&ASKED] else { return };
    let k = cx.kit();
    let field = asked.name.as_ref().map(|name| {
        let input = TextInput::new(name)
            .label(asked.title.as_str())
            .width(None)
            .on_edit_opt(|app: &mut App| app[&ASKED].as_mut()?.name.as_mut())
            .on_submit(answer)
            .autofocus()
            .select_all_on_focus(true);
        let input = match &asked.placeholder {
            Some(placeholder) => input.placeholder(placeholder.as_str()),
            None => input,
        };
        input.build(&k).key("question-name")
    });
    let yes = large(asked.yes);
    let yes = if asked.ends { danger(yes, &k) } else { solid(yes) };
    let yes = yes.disabled(asked.is_empty()).on_press(answer).build(&k);
    let yes = match asked.name {
        // Enter in the field answers too.
        Some(_) => yes,
        None => yes.default_button().autofocus(),
    };
    let question = Dialog {
        key: "question",
        title: &asked.title,
        words: asked.text.as_deref(),
        parts: Vec::from_iter(field),
        yes: Some(yes.key("question-yes")),
        no: Some("Cancel"),
        is_alert: true,
        close: cancel,
    };
    let width = if asked.name.is_some() {
        DIALOG_POPUP_SMALL_WIDTH
    } else {
        DIALOG_POPUP_WIDTH
    };
    question.draw_with_width(width, cx, over);
}
