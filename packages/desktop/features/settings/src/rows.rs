//! From OpenCode, packages/desktop/features/settings/src/rows.rs at 43d7c61db (MIT); changed: our colours and sizes, no
//! narrow layout, and a row has its control, as in the present client's ui/settings/mod.rs at aa0908a79.
//!
//! The rows of a page: a name with a line about it, and beside them the control that changes the setting. A setting that is
//! not at its usual value has a button that brings it back.

use std::rc::Rc;

use rune::{El, TextStyle, Tx, col, row, rule, text};
use rune_kit::headless::select_option_key;
use rune_kit::{Kit, NumberField, NumberFieldState, Select, SelectAppearance, SelectOption, Switch};
use vibest_client::settings::files::FILES;
use vibest_client::settings::{Range, Settings};
use vibest_kernel::App;
use vibest_ui::icons;
use vibest_ui::look::for_list;
use vibest_ui::parts::icon_button;
use vibest_ui::style::{BODY, CARD_INSET_X, INLINE_GAP, META, RADIUS, SECTION};
use vibest_ui::theme::Palette;

use crate::{Group, OPEN};

const TITLE: TextStyle = BODY;
const ABOUT: TextStyle = META;
const SECTION_GAP: f32 = 10.0;
const ROW_GAP: f32 = 16.0;
const ROW_PAD: f32 = 10.0;
const ABOUT_GAP: f32 = 2.0;
const RULE: f32 = 0.5;
const LIST_WIDTH: f32 = 200.0;
/// With less room beside it, the control of a row stands under the words.
const WORDS_WIDTH: f32 = 140.0;

/// Something a control does to the app.
type Change = Rc<dyn Fn(&mut App)>;
type Names = Rc<dyn Fn(&App) -> Vec<String>>;
type Choose = Rc<dyn Fn(&mut App, &str, &mut Tx)>;

pub struct Row {
    /// What tells it from the others of its page.
    pub key: String,
    title: String,
    about: String,
    /// A button under the words. They stand at the top then, beside a control that is higher than they are.
    under: Option<El>,
    control: Control,
    /// Brings the usual value back. None while it has that.
    reset: Option<Change>,
}

enum Control {
    Number {
        value: f64,
        range: Range,
        set: fn(&mut Settings, f64),
    },
    Switch {
        is_on: bool,
        set: fn(&mut Settings, bool),
    },
    List {
        chosen: String,
        names: Names,
        choose: Choose,
    },
    Own(El),
}

impl Row {
    fn new(title: &str, control: Control) -> Self {
        Self {
            key: title.to_lowercase().replace(' ', "-"),
            title: title.into(),
            about: String::new(),
            under: None,
            control,
            reset: None,
        }
    }

    /// A row with a control that is not one of a setting.
    pub fn own(key: impl Into<String>, title: &str, control: El) -> Self {
        Self {
            key: key.into(),
            ..Self::new(title, Control::Own(control))
        }
    }

    /// A row with a list of names, and what choosing one does.
    pub fn list(
        title: &str,
        chosen: &str,
        names: impl Fn(&App) -> Vec<String> + 'static,
        choose: impl Fn(&mut App, &str, &mut Tx) + 'static,
    ) -> Self {
        let list = Control::List {
            chosen: chosen.into(),
            names: Rc::new(names),
            choose: Rc::new(choose),
        };
        Self::new(title, list)
    }

    pub fn about(mut self, words: impl Into<String>) -> Self {
        self.about = words.into();
        self
    }

    pub fn under(mut self, button: El) -> Self {
        self.under = Some(button);
        self
    }

    /// Says how the usual value comes back, unless it is there.
    pub fn usual(mut self, is_usual: bool, back: impl Fn(&mut App) + 'static) -> Self {
        self.reset = (!is_usual).then(|| Rc::new(back) as Change);
        self
    }

    /// The open list of its values, over the window.
    pub fn open_list(self, app: &App, k: &Kit, over: &mut Vec<El>) {
        if let Control::List { chosen, names, choose } = self.control {
            list(app, (&self.key, &self.title), &chosen, &names(app), choose).build_overlay(&for_list(k), over);
        }
    }
}

pub fn number(app: &App, title: &str, range: Range, get: fn(&Settings) -> f64, set: fn(&mut Settings, f64)) -> Row {
    let value = get(app[&FILES].settings());
    let usual = get(&Settings::default());
    Row::new(title, Control::Number { value, range, set }).usual(value == usual, move |app| {
        app[&FILES].change(|settings| set(settings, usual));
    })
}

pub fn switch(app: &App, title: &str, get: fn(&Settings) -> bool, set: fn(&mut Settings, bool)) -> Row {
    let is_on = get(app[&FILES].settings());
    let usual = get(&Settings::default());
    Row::new(title, Control::Switch { is_on, set }).usual(is_on == usual, move |app| {
        app[&FILES].change(|settings| set(settings, usual));
    })
}

/// One of a list of names.
pub fn named(
    app: &App,
    title: &str,
    names: impl Fn(&App) -> Vec<String> + 'static,
    get: impl Fn(&Settings) -> String,
    set: impl Fn(&mut Settings, &str) + 'static,
) -> Row {
    let chosen = get(app[&FILES].settings());
    let usual = get(&Settings::default());
    let back = Rc::new(set);
    let set = back.clone();
    let list = Row::list(title, &chosen, names, move |app, name, _| {
        app[&FILES].change(|settings| set(settings, name));
    });
    list.usual(chosen == usual, move |app| {
        app[&FILES].change(|settings| back(settings, &usual));
    })
}

/// One of a few values, each with its label.
pub fn choice<T: Copy + PartialEq + 'static>(
    app: &App,
    title: &str,
    choices: &'static [(T, &'static str)],
    get: fn(&Settings) -> T,
    set: fn(&mut Settings, T),
) -> Row {
    let label = move |settings: &Settings| {
        let chosen = choices.iter().find(|(value, _)| *value == get(settings));
        chosen.map_or("", |(_, label)| *label).to_string()
    };
    let names = move |_: &App| choices.iter().map(|(_, label)| label.to_string()).collect();
    named(app, title, names, label, move |settings, chosen| {
        if let Some((value, _)) = choices.iter().find(|(_, label)| *label == chosen) {
            set(settings, *value);
        }
    })
}

/// A part of a page: its heading over the card with its rows.
pub fn section(app: &App, (title, rows): Group, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let count = rows.len();
    let card = col()
        .w_full()
        .px(CARD_INSET_X)
        .radius(RADIUS)
        .border(1.0, p.border)
        .fill(p.popover);
    let card = rows.into_iter().enumerate().fold(card, |card, (at, row)| {
        card.child(setting(app, row, k))
            .children((at + 1 < count).then(|| rule(RULE, p.border)))
    });
    let title = text(title).font(SECTION).color(p.foreground);
    col().w_full().gap(SECTION_GAP).child(title).child(card)
}

fn setting(app: &App, mut item: Row, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let about = (!item.about.is_empty()).then(|| text(item.about.as_str()).font(ABOUT).color(p.muted).wrap());
    let under = item.under.take();
    let is_high = under.is_some();
    let words = col()
        .grow(1.0)
        .flex_basis(WORDS_WIDTH)
        .shrink()
        .min_w(0.0)
        .gap(ABOUT_GAP)
        .child(text(item.title.as_str()).font(TITLE).color(p.foreground).wrap())
        .children(about)
        .children(under.map(|under| row().pt(ROW_PAD).child(under)));
    let reset = item.reset.clone().map(|back| {
        icon_button(&icons::REFRESH_CW, "Back to the usual", false)
            .on_press(move |app: &mut App| back(app))
            .build(k)
            .key(format!("reset-{}", item.key))
    });
    let line = row()
        .key(format!("setting-{}", item.key))
        .w_full()
        .flex_wrap()
        .gap(ROW_GAP)
        .py(ROW_PAD);
    let line = if is_high { line.items_start() } else { line.center_y() };
    line.child(words).child(
        row()
            .shrink()
            .min_w(0.0)
            .gap(INLINE_GAP)
            .center_y()
            .children(reset)
            .child(control(app, item, k).shrink().min_w(0.0)),
    )
}

fn control(app: &App, item: Row, k: &Kit) -> El {
    let Row { key, title, about, .. } = item;
    match item.control {
        Control::Number { value, range, set } => {
            let fresh = NumberFieldState::default();
            let typed = app[&OPEN].numbers.get(&key).unwrap_or(&fresh);
            let of = key.clone();
            NumberField::new(typed)
                .width(Some(LIST_WIDTH))
                .label(title)
                .description(about)
                .range(range.min..=range.max)
                .step(range.step)
                .decimals(2)
                .allow_empty(false)
                .stepper(true)
                .controlled_value(Some(value))
                .on_edit(move |app: &mut App| app[&OPEN].numbers.entry(of.clone()).or_default())
                .on_commit(move |app: &mut App, value| {
                    if let Some(value) = value {
                        app[&FILES].change(|settings| set(settings, value));
                    }
                })
                .build(k)
                .key(key)
        }
        Control::Switch { is_on, set } => Switch::new(is_on)
            .key(key)
            .label(title)
            .hide_label()
            .on_toggle(move |app: &mut App| app[&FILES].change(|settings| set(settings, !is_on)))
            .build(k),
        // Its values are read once it is open: there can be hundreds of fonts.
        Control::List { chosen, choose, .. } => list(app, (&key, &title), &chosen, &[], choose).build_trigger(k),
        Control::Own(control) => control,
    }
}

fn list(app: &App, (key, title): (&str, &str), chosen: &str, names: &[String], choose: Choose) -> Select {
    let (of, now) = (key.to_string(), select_option_key(key, chosen));
    Select::options(key, names.iter().map(|name| SelectOption::new(name, name)))
        .label(title)
        .appearance(SelectAppearance::Field)
        .width(LIST_WIDTH)
        .match_trigger_width()
        .current(Some(chosen))
        .current_label(Some(chosen))
        .open(app[&OPEN].list.as_deref() == Some(key))
        .on_toggle_tx(move |app: &mut App, tx: &mut Tx| {
            let list = &mut app[&OPEN].list;
            *list = match list.take() {
                Some(open) if open == of => None,
                _ => Some(of.clone()),
            };
            // Shown from the start: the first arrow would only show which row has the keyboard.
            if list.is_some() {
                tx.focus(now.clone(), true);
            }
        })
        .on_close(|app: &mut App| app[&OPEN].list = None)
        .on_choose(move |app: &mut App, name: &str, tx: &mut Tx| {
            app[&OPEN].list = None;
            choose(app, name, tx);
        })
}
