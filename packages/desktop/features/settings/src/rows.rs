//! From OpenCode, packages/desktop/features/settings/src/rows.rs at 43d7c61db (MIT); changed: our colours and sizes, no
//! narrow layout, and a row has its control, as in the present client's ui/settings/mod.rs at aa0908a79.
//!
//! The rows of a page: a name with a line about it, and beside them the control that changes the setting. A setting that is
//! not at its usual value has a button that brings it back.

use std::rc::Rc;

use rune::{Align, El, Tx, col, row, rule, text};
use rune_kit::headless::{select_option_key, toggle_combobox};
use rune_kit::{
    Combobox, ComboboxOption, ControlSize, Kit, NumberField, NumberFieldState, Select, SelectAppearance, SelectOption,
    Slider, Switch,
};
use vibest_client::settings::files::FILES;
use vibest_client::settings::{Range, Settings};
use vibest_kernel::App;
use vibest_ui::icons;
use vibest_ui::look::{for_list, for_slider};
use vibest_ui::parts::{inline_icon_button, raised, section_label};
use vibest_ui::style::{
    BORDER_LINE, CARD_PADDING, CARD_ROUNDED, INLINE_GAP, INPUT_HEIGHT, SPACING_0_5, SPACING_2, SPACING_4, TEXT_SM,
    TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::{Group, OPEN};

const SECTION_GAP: f32 = SPACING_2;
const ROW_GAP: f32 = SPACING_4;
const ROW_PAD: f32 = SPACING_2;
const ABOUT_GAP: f32 = SPACING_0_5;
const LIST_WIDTH: f32 = 200.0;
const SLIDER_VALUE_WIDTH: f32 = 40.0;
/// With less room beside it, the control of a row stands under the words.
const WORDS_WIDTH: f32 = 140.0;

/// Something a control does to the app.
type Change = Rc<dyn Fn(&mut App)>;
type Options = Rc<dyn Fn(&App) -> Vec<(String, String)>>;
type Choose = Rc<dyn Fn(&mut App, &str, &mut Tx)>;
pub type SettingNumber = (fn(&Settings) -> f64, fn(&mut Settings, f64));
pub type LiveNumber = (fn(&App) -> Option<f64>, fn(&mut App, Option<f64>));

pub struct Row {
    /// What tells it from the others of its page.
    pub key: String,
    title: String,
    about: String,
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
    Slider {
        value: f64,
        range: Range,
        format: fn(f64) -> String,
        set: fn(&mut Settings, f64),
        preview: fn(&mut App, Option<f64>),
    },
    Switch {
        is_on: bool,
        set: fn(&mut Settings, bool),
    },
    List {
        chosen: String,
        chosen_label: String,
        options: Options,
        choose: Choose,
        /// The list has a field to type in.
        searched: bool,
    },
    Own(El),
}

impl Row {
    fn new(title: &str, control: Control) -> Self {
        Self {
            key: title.to_lowercase().replace(' ', "-"),
            title: title.into(),
            about: String::new(),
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
        Self::options(
            title,
            (chosen, chosen),
            move |app| names(app).into_iter().map(|name| (name.clone(), name)).collect(),
            choose,
        )
    }

    /// A row with a list of `(value, label)` options, storing `value` while displaying `label`.
    pub fn options(
        title: &str,
        chosen: (&str, &str),
        options: impl Fn(&App) -> Vec<(String, String)> + 'static,
        choose: impl Fn(&mut App, &str, &mut Tx) + 'static,
    ) -> Self {
        let list = Control::List {
            chosen: chosen.0.into(),
            chosen_label: chosen.1.into(),
            options: Rc::new(options),
            choose: Rc::new(choose),
            searched: false,
        };
        Self::new(title, list)
    }

    /// A list too long to scroll through: it opens with a field to type in.
    pub fn searched(mut self) -> Self {
        if let Control::List { searched, .. } = &mut self.control {
            *searched = true;
        }
        self
    }

    pub fn about(mut self, words: impl Into<String>) -> Self {
        self.about = words.into();
        self
    }

    /// Says how the usual value comes back, unless it is there.
    pub fn usual(mut self, is_usual: bool, back: impl Fn(&mut App) + 'static) -> Self {
        self.reset = (!is_usual).then(|| Rc::new(back) as Change);
        self
    }

    /// The open list of its values, over the window.
    pub fn open_list(self, app: &App, k: &Kit, over: &mut Vec<El>) {
        if let Control::List {
            chosen,
            chosen_label,
            options,
            choose,
            searched,
        } = self.control
        {
            let options = options(app);
            if searched {
                let options: Vec<ComboboxOption> = options
                    .iter()
                    .map(|(value, label)| ComboboxOption::new(value, label))
                    .collect();
                // It opens under the button of the list, which has the same key.
                Combobox::new(self.key, &app[&OPEN].search, &options, |app: &mut App| {
                    &mut app[&OPEN].search
                })
                .label(self.title)
                .current(Some(&chosen))
                .match_trigger_width()
                .on_choose(move |app: &mut App, name: &str, tx: &mut Tx| choose(app, name, tx))
                .build_overlay(&for_list(k), over);
                return;
            }
            list(
                app,
                (&self.key, &self.title),
                (&chosen, &chosen_label),
                &options,
                false,
                choose,
            )
            .build_overlay(&for_list(k), over);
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

pub fn slider(
    app: &App,
    title: &str,
    range: Range,
    format: fn(f64) -> String,
    (get, set): SettingNumber,
    (draft, preview): LiveNumber,
) -> Row {
    let stored = get(app[&FILES].settings());
    let value = draft(app).unwrap_or(stored);
    let usual = get(&Settings::default());
    Row::new(
        title,
        Control::Slider {
            value,
            range,
            format,
            set,
            preview,
        },
    )
    .usual(stored == usual, move |app| {
        preview(app, None);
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

/// One of a list of names, displaying a formatted label while keeping the raw name in settings.
pub fn labeled(
    app: &App,
    title: &str,
    names: impl Fn(&App) -> Vec<String> + 'static,
    label: fn(&str) -> String,
    get: impl Fn(&Settings) -> String,
    set: impl Fn(&mut Settings, &str) + 'static,
) -> Row {
    let chosen = get(app[&FILES].settings());
    let usual = get(&Settings::default());
    let back = Rc::new(set);
    let set = back.clone();
    let chosen_label = label(&chosen);
    let list = Row::options(
        title,
        (&chosen, &chosen_label),
        move |app| {
            names(app)
                .into_iter()
                .map(|name| {
                    let display = label(&name);
                    (name, display)
                })
                .collect()
        },
        move |app, name, _| {
            app[&FILES].change(|settings| set(settings, name));
        },
    );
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
    let card = raised(col(), &p).radius(CARD_ROUNDED).w_full().px(CARD_PADDING);
    let card = rows.into_iter().enumerate().fold(card, |card, (at, row)| {
        card.child(setting(app, row, k))
            .children((at + 1 < count).then(|| rule(BORDER_LINE, p.border)))
    });
    let title = section_label(title, p.muted_foreground).px(CARD_PADDING);
    col().w_full().gap(SECTION_GAP).child(title).child(card)
}

fn setting(app: &App, item: Row, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let about =
        (!item.about.is_empty()).then(|| text(item.about.as_str()).font(TEXT_XS).color(p.muted_foreground).wrap());
    let words = col()
        .grow(1.0)
        .flex_basis(WORDS_WIDTH)
        .shrink()
        .min_w(0.0)
        .gap(ABOUT_GAP)
        .child(text(item.title.as_str()).font(TEXT_SM).color(p.foreground).wrap())
        .children(about);
    let reset = item.reset.clone().map(|back| {
        inline_icon_button(&icons::REFRESH_CW, "Back to the usual", false)
            .on_press(move |app: &mut App| back(app))
            .build(k)
            .key(format!("reset-{}", item.key))
    });
    row()
        .key(format!("setting-{}", item.key))
        .w_full()
        .flex_wrap()
        .gap(ROW_GAP)
        .py(ROW_PAD)
        .center_y()
        .child(words)
        .child(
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
        Control::Slider {
            value,
            range,
            format,
            set,
            preview,
        } => {
            let p = k.ext::<Palette>();
            let shown = format(value);
            let value_key = format!("{key}-value");
            let slider = Slider::new(key, value as f32)
                .range(range.min as f32..=range.max as f32)
                .step(range.step as f32)
                .label(title)
                .hide_label()
                .value_text(shown.clone())
                .fill()
                .on_change(move |app: &mut App, next: f32, done: bool| {
                    let next = f64::from(next);
                    if done {
                        preview(app, None);
                        app[&FILES].change(|settings| set(settings, next));
                    } else {
                        preview(app, Some(next));
                    }
                })
                .on_cancel(move |app: &mut App| preview(app, None))
                .build(&for_slider(k));
            let label = text(shown)
                .key(value_key)
                .font(TEXT_SM)
                .color(p.muted_foreground)
                .w(SLIDER_VALUE_WIDTH)
                .shrink_by(0.0)
                .align(Align::End);
            row()
                .w(LIST_WIDTH)
                .max_w_full()
                .gap(INLINE_GAP)
                .center_y()
                .child(slider.grow(1.0))
                .child(label)
        }
        Control::Switch { is_on, set } => Switch::new(is_on)
            .key(key)
            .label(title)
            .hide_label()
            .on_toggle(move |app: &mut App| app[&FILES].change(|settings| set(settings, !is_on)))
            .build(k),
        // Its values are read once it is open: there can be hundreds of fonts.
        Control::List {
            chosen,
            chosen_label,
            choose,
            searched,
            ..
        } => list(app, (&key, &title), (&chosen, &chosen_label), &[], searched, choose)
            .build_trigger(k)
            .h(INPUT_HEIGHT),
        Control::Own(control) => control,
    }
}

fn list(
    app: &App,
    (key, title): (&str, &str),
    (chosen, chosen_label): (&str, &str),
    options: &[(String, String)],
    searched: bool,
    choose: Choose,
) -> Select {
    let (of, now) = (key.to_string(), select_option_key(key, chosen));
    let value = chosen.to_string();
    let is_open = app[&OPEN].list.as_deref() == Some(key) && (!searched || app[&OPEN].search.is_open());
    Select::options(
        key,
        options.iter().map(|(value, label)| SelectOption::new(value, label)),
    )
    .label(title)
    .appearance(SelectAppearance::Field)
    // The one with the padding of a field.
    .control_size(ControlSize::ExtraLarge)
    .width(LIST_WIDTH)
    .match_trigger_width()
    .current(Some(chosen))
    .current_label(Some(chosen_label))
    .open(is_open)
    .on_toggle_tx(move |app: &mut App, tx: &mut Tx| {
        if searched {
            let open = &mut app[&OPEN];
            open.list = Some(of.clone());
            toggle_combobox(&mut open.search, Some(&value), &of, tx);
            return;
        }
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
