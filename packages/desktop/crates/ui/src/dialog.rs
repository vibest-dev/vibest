//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/confirm.rs at 1761c6f50; changed: drawn with
//! the dialog of Rune's kit that has no look of its own, and the question is state.
//!
//! Questions the person answers before something is done.

use rune::{Cx, El, TextEdit, Transition, Tx, col, el, row, text};
use rune_kit::headless::Dialog;
use rune_kit::{Button, ButtonVariant, KitCx as _, TextInput, popover};
use vibest_kernel::{App, Slot};

use crate::motion;
use crate::parts::{danger, solid};
use crate::style::{INLINE_GAP, RADIUS_MD, TEXT_BASE_SEMIBOLD, TEXT_SM};
use crate::theme::Palette;

const WIDTH: f32 = 400.0;
const PADDING: f32 = 16.0;
/// How far under the top of the window a question is.
const TOP: f32 = 70.0;

type Answer = Box<dyn FnOnce(&mut App, String, &mut Tx)>;

/// What the person is asked.
pub(crate) struct Asked {
    title: String,
    text: Option<String>,
    /// The name being typed, in a question for one.
    name: Option<TextEdit>,
    yes: &'static str,
    answer: Answer,
}

pub(crate) static ASKED: Slot<Option<Asked>> = Slot::new();

/// Asks before something that cannot be undone. `yes` names what happens then, such as "Stop"; Cancel and Escape do
/// nothing.
pub fn confirm(
    app: &mut App,
    title: impl Into<String>,
    words: impl Into<String>,
    yes: &'static str,
    on_yes: impl FnOnce(&mut App, &mut Tx) + 'static,
) {
    app[&ASKED] = Some(Asked {
        title: title.into(),
        text: Some(words.into()),
        name: None,
        yes,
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
        yes: "Rename",
        answer: Box::new(on_name),
    });
}

/// Asks for the name of something new. Without one nothing is made.
pub fn create(app: &mut App, title: impl Into<String>, on_name: impl FnOnce(&mut App, String, &mut Tx) + 'static) {
    app[&ASKED] = Some(Asked {
        title: title.into(),
        text: None,
        name: Some(TextEdit::default()),
        yes: "Create",
        answer: Box::new(|app, name, tx| {
            if !name.is_empty() {
                on_name(app, name, tx);
            }
        }),
    });
}

/// Closes a question before its answer is carried out, so that the keyboard is back where it was.
fn answer(app: &mut App, tx: &mut Tx) {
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
    let p = k.ext::<Palette>();
    let words = asked.text.as_ref();
    let words = words.map(|words| {
        text(words.as_str())
            .font(TEXT_SM)
            .color(p.muted_foreground)
            .wrap()
            .w_full()
    });
    let field = asked.name.as_ref().map(|name| {
        TextInput::new(name)
            .label(asked.title.as_str())
            .large()
            .width(None)
            .on_edit_opt(|app: &mut App| app[&ASKED].as_mut()?.name.as_mut())
            .on_submit(answer)
            .autofocus()
            .select_all_on_focus(true)
            .build(&k)
            .key("question-name")
    });
    let yes = Button::new(asked.yes).control_size(rune_kit::ControlSize::Large);
    let yes = match asked.name {
        Some(_) => solid(yes).on_press(answer).build(&k),
        None => danger(yes, &k).on_press(answer).build(&k).default_button().autofocus(),
    };
    let no = Button::new("Cancel")
        .variant(ButtonVariant::Outline)
        .control_size(rune_kit::ControlSize::Large)
        .on_press(cancel)
        .build(&k);
    let question = col()
        .w(WIDTH)
        .padding(PADDING)
        .gap(PADDING)
        .child(
            col()
                .gap(INLINE_GAP)
                .child(
                    text(asked.title.as_str())
                        .font(TEXT_BASE_SEMIBOLD)
                        .color(p.foreground)
                        .wrap()
                        .w_full(),
                )
                .children(words)
                .children(field),
        )
        .child(
            row()
                .w_full()
                .justify_end()
                .gap(INLINE_GAP)
                .child(no.key("question-no"))
                .child(yes.key("question-yes")),
        );
    let question =
        popover::raised(&k, question, RADIUS_MD).transition(motion::fade().combined(Transition::offset(0.0, -8.0)));
    Dialog::alert("question")
        .open(true)
        .modal(true)
        .label(asked.title.as_str())
        .scrim(el().fill(k.c.scrim).transition(motion::fade()))
        .layer_box(col().items_center().pt(TOP))
        .on_close(cancel)
        .content(question)
        .build(over);
}
