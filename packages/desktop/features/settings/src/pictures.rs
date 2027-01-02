//! Color mode and the themes, chosen by small pictures of the window in the theme's own colours.

use rune::{Align, Cursor, El, Tx, col, el, row, text};
use rune_kit::KitCx as _;
use rune_kit::headless::{RadioGroup, RadioItem};
use vibest_client::settings::files::FILES;
use vibest_client::settings::{ColorMode, Settings, ThemeName, theme_label};
use vibest_kernel::App;
use vibest_ui::style::{
    BORDER_FOCUS, BORDER_LINE, RADIUS_MD, RADIUS_XS, SPACING_0_5, SPACING_1, SPACING_2, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;

use crate::rows::Row;

const WIDTH: f32 = 92.0;
const HEIGHT: f32 = 66.0;
/// The pane in a picture: where it starts and how big it is.
const PANE: (f32, f32, f32, f32) = (30.0, 5.0, 58.0, 57.0);

struct Choice<'a> {
    value: String,
    label: String,
    face: &'a Palette,
    /// Drawn over the right half of the picture.
    half: Option<&'a Palette>,
}

pub fn color_mode(app: &App, cx: &rune::Cx<App>) -> Row {
    let files = &app[&FILES];
    let (light, dark) = (files.light(), files.dark());
    let choices = [
        (ColorMode::System, "System", light, Some(dark)),
        (ColorMode::Light, "Light", light, None),
        (ColorMode::Dark, "Dark", dark, None),
    ];
    let now = files.settings().color_mode;
    let usual = Settings::default().color_mode;
    let chosen = choices
        .iter()
        .find(|(mode, ..)| *mode == now)
        .map_or("", |(_, name, _, _)| *name);
    let choices = choices.map(|(_, name, face, half)| Choice {
        value: name.into(),
        label: name.into(),
        face,
        half,
    });
    let pictures = pictures(cx, "color-mode", "Color mode", chosen, choices.into(), |app, name| {
        let mode = match name {
            "Light" => ColorMode::Light,
            "Dark" => ColorMode::Dark,
            _ => ColorMode::System,
        };
        app[&FILES].change(|settings| settings.color_mode = mode);
    });
    Row::own("color-mode", "Color mode", pictures).usual(now == usual, move |app| {
        app[&FILES].change(|settings| settings.color_mode = usual);
    })
}

/// The themes of one mode, every one there is.
pub fn theme(app: &App, cx: &rune::Cx<App>, is_dark: bool) -> Row {
    let (key, title) = match is_dark {
        true => ("dark-theme", "Dark theme"),
        false => ("light-theme", "Light theme"),
    };
    let files = &app[&FILES];
    let of = move |theme: &ThemeName| match is_dark {
        true => theme.dark().to_string(),
        false => theme.light().to_string(),
    };
    let chosen = of(&files.settings().theme);
    let usual = of(&Settings::default().theme);
    let mut choices: Vec<Choice> = files
        .looks(is_dark)
        .iter()
        .map(|(name, palette)| Choice {
            value: name.clone(),
            label: theme_label(name),
            face: palette,
            half: None,
        })
        .collect();
    // One that a file names for this mode although it is of the other one.
    if !choices.iter().any(|choice| choice.value == chosen) {
        let palette = if is_dark { files.dark() } else { files.light() };
        choices.push(Choice {
            value: chosen.clone(),
            label: theme_label(&chosen),
            face: palette,
            half: None,
        });
    }
    let use_it = move |app: &mut App, name: &str| {
        app[&FILES].use_theme(name.into(), is_dark);
    };
    let pictures = pictures(cx, key, title, &chosen, choices, use_it);
    Row::own(key, title, pictures).usual(chosen == usual, move |app| use_it(app, &usual.clone()))
}

fn pictures(
    cx: &rune::Cx<App>,
    key: &str,
    title: &str,
    chosen: &str,
    choices: Vec<Choice>,
    choose: impl Fn(&mut App, &str) + 'static,
) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let items = choices.into_iter().map(|choice| {
        let is_chosen = choice.value == chosen;
        let frame = el().size(WIDTH, HEIGHT).radius(RADIUS_MD);
        let frame = match is_chosen {
            true => frame.outline(BORDER_FOCUS, BORDER_FOCUS, p.foreground),
            false => frame.outline(BORDER_LINE, 0.0, p.border),
        };
        let (font, ink) = match is_chosen {
            true => (TEXT_XS_MEDIUM, p.foreground),
            false => (TEXT_XS, p.muted_foreground),
        };
        let tile = col()
            .key(format!("{key}-option-{}", choice.value))
            .w(WIDTH)
            .gap(SPACING_1)
            .radius(RADIUS_MD)
            .cursor(Cursor::Pointer)
            .child(frame.child(picture(choice.face, choice.half)))
            .child(
                text(choice.label.as_str())
                    .font(font)
                    .color(ink)
                    .w_full()
                    .align(Align::Center)
                    .truncate(),
            );
        let tile_key = format!("{key}-option-{}", choice.value);
        RadioItem::new(choice.value, choice.label)
            // A click leaves the keyboard here, so the arrows go on from it.
            .on_select_tx(move |_: &mut App, tx: &mut Tx| tx.focus(tile_key.clone(), false))
            .checked(is_chosen)
            .visual(tile)
    });
    RadioGroup::new(format!("{key}-pictures"))
        .label(title)
        .container(row().flex_wrap().gap(SPACING_2).py(SPACING_1))
        .items(items)
        .on_select(move |app: &mut App, _: usize, value: &str| choose(app, value))
        .build()
}

/// One window in small, and with `half` that one over its right half.
fn picture(face: &Palette, half: Option<&Palette>) -> El {
    let half = half.map(|p| {
        let right = el().absolute(WIDTH / 2.0, 0.0).size(WIDTH / 2.0, HEIGHT).clip_soft(0.0);
        right.child(window(p).absolute(-WIDTH / 2.0, 0.0))
    });
    el().size(WIDTH, HEIGHT)
        .clip_rounded(RADIUS_MD)
        .child(window(face))
        .children(half)
}

/// The window in small: the sidebar's rows, and a pane with a message and two lines.
fn window(p: &Palette) -> El {
    let bar = |x: f32, y: f32, w: f32, color| el().absolute(x, y).size(w, 3.0).radius(SPACING_0_5).fill(color);
    let (x, y, w, h) = PANE;
    let pane = el()
        .absolute(x, y)
        .size(w, h)
        .radius(RADIUS_MD - SPACING_1 / 2.0)
        .fill(p.background)
        .outline(BORDER_LINE, 0.0, p.pane_border);
    let message = el()
        .absolute(52.0, 11.0)
        .size(29.0, 7.0)
        .radius(RADIUS_XS)
        .fill(p.foreground.alpha(0.14));
    el().size(WIDTH, HEIGHT)
        .fill(p.sidebar)
        .child(bar(8.0, 10.0, 19.0, p.foreground.alpha(0.65)))
        .child(bar(8.0, 17.0, 19.0, p.foreground.alpha(0.45)))
        .child(bar(8.0, 24.0, 19.0, p.foreground.alpha(0.3)))
        .child(pane)
        .child(message)
        .child(bar(38.0, 34.0, 44.0, p.muted_foreground.alpha(0.7)))
        .child(bar(38.0, 41.0, 34.0, p.muted_foreground.alpha(0.7)))
}
