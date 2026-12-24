//! The Look page: colours, fonts and sizes.

use gpui_kit::component::setting::{SettingField, SettingItem, SettingPage};
use gpui_kit::{App, SharedString};

use super::{choice, group, named, number, option, page as page_of, switch};
use crate::settings::{
    self, CELL_WIDTH, CONTRAST, ColorMode, FONT_SIZE, FONT_WEIGHT, Helpers, LINE_HEIGHT, Marks, PANE_FADE,
    SCROLL_SPEED, ThemeName, files,
};

pub fn page(fonts: &[String], cx: &App) -> SettingPage {
    let themes = files::themes(cx);
    let appearance = group(
        "Appearance",
        [
            choice(
                "Color mode",
                &[
                    (ColorMode::System, "System"),
                    (ColorMode::Light, "Light"),
                    (ColorMode::Dark, "Dark"),
                ],
                |s| s.color_mode,
                |s, mode| s.color_mode = mode,
            ),
            named(
                "Light theme",
                &themes,
                |s| s.theme.light(),
                |s, light| {
                    let dark = s.theme.dark().into();
                    s.theme = ThemeName::ByMode { light, dark };
                },
            ),
            named(
                "Dark theme",
                &themes,
                |s| s.theme.dark(),
                |s, dark| {
                    let light = s.theme.light().into();
                    s.theme = ThemeName::ByMode { light, dark };
                },
            ),
            zoom().description("Everything in the window. Cmd-+ and Cmd-- change it too, Cmd-0 takes it back."),
            named(
                "Interface font",
                fonts,
                |s| &s.interface_font,
                |s, font| s.interface_font = font,
            ),
            choice(
                "Project marks",
                &[(Marks::Color, "Color"), (Marks::Letter, "Letter")],
                |s| s.project_marks,
                |s, marks| s.project_marks = marks,
            )
            .description("A dot in the project's color, or its icon or letters."),
            choice(
                "Helpers",
                &[(Helpers::Show, "Show"), (Helpers::Folded, "Folded")],
                |s| s.helpers,
                |s, helpers| s.helpers = helpers,
            )
            .description("How the agents under an agent start in Agents. What you folded or opened stays so."),
        ],
    );
    let text = group(
        "Terminal text",
        [
            named("Font", fonts, |s| &s.terminal_font, |s, font| s.terminal_font = font),
            number(
                "Size",
                FONT_SIZE,
                |s| s.terminal_font_size,
                |s, size| s.terminal_font_size = size,
            ),
            number(
                "Weight",
                FONT_WEIGHT,
                |s| s.terminal_font_weight.into(),
                |s, weight| s.terminal_font_weight = weight as u16,
            ),
            number(
                "Weight of bold text",
                FONT_WEIGHT,
                |s| s.terminal_font_weight_bold.into(),
                |s, weight| s.terminal_font_weight_bold = weight as u16,
            ),
            number(
                "Line height",
                LINE_HEIGHT,
                |s| s.terminal_line_height,
                |s, height| s.terminal_line_height = height,
            ),
            number(
                "Cell width",
                CELL_WIDTH,
                |s| s.terminal_cell_width,
                |s, width| s.terminal_cell_width = width,
            ),
            switch("Ligatures", |s| s.terminal_ligatures, |s, on| s.terminal_ligatures = on),
            switch(
                "Right-to-left text",
                |s| s.terminal_right_to_left,
                |s, on| s.terminal_right_to_left = on,
            )
            .description("Shows it in reading order."),
            number(
                "Minimum contrast",
                CONTRAST,
                |s| s.terminal_minimum_contrast,
                |s, contrast| s.terminal_minimum_contrast = contrast,
            )
            .description("1 leaves the colors of a program as they are."),
        ],
    );
    let terminal = group(
        "Terminal",
        [
            number(
                "Scroll speed",
                SCROLL_SPEED,
                |s| s.terminal_scroll_speed,
                |s, speed| s.terminal_scroll_speed = speed,
            ),
            switch("Scrollbar", |s| s.terminal_scrollbar, |s, on| s.terminal_scrollbar = on),
            switch("Copy on select", |s| s.copy_on_select, |s, on| s.copy_on_select = on),
            switch(
                "Programs write the clipboard",
                |s| s.clipboard_write,
                |s, on| s.clipboard_write = on,
            ),
            number(
                "Fade the other panes",
                PANE_FADE,
                |s| s.pane_fade,
                |s, fade| s.pane_fade = fade,
            )
            .description("From 0 to 1: how pale the panes without the keyboard are."),
        ],
    );
    page_of("Look", [appearance, text, terminal]).default_open(true)
}

/// In tenths, as the keys change it.
fn zoom() -> SettingItem {
    let percent = |zoom: f64| SharedString::from(format!("{}%", (zoom * 100.).round()));
    let field = SettingField::scrollable_dropdown(
        (5..=30)
            .map(|tenths| option(&percent(f64::from(tenths) / 10.)))
            .collect(),
        move |cx| percent(settings::get(cx).zoom),
        |chosen, cx| {
            if let Ok(percent) = chosen.trim_end_matches('%').parse::<f64>() {
                settings::change(cx, |settings| settings.zoom = percent / 100.);
            }
        },
    );
    SettingItem::new("Zoom", field.default_value(percent(1.)))
}
