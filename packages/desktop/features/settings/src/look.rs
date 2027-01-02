//! From the present client, apps/vibest-desktop/crates/app/src/ui/settings/look.rs at aa0908a79; changed: the rows are
//! those of `rows`, and the fonts are those Rune finds.
//!
//! The Look page: colours, fonts and sizes.

use rune::Cx;
use rune::text::installed_families;
use vibest_client::settings::files::FILES;
use vibest_client::settings::{
    BLUR, CELL_WIDTH, CONTRAST, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, OptionKey, SCROLL_SPEED, SIDEBAR_TRANSPARENCY,
};
use vibest_kernel::App;
use vibest_ui::look::{
    GEIST_MONO, MONO, SANS, blur_available, blur_preview, preview_blur, preview_sidebar_transparency,
    sidebar_transparency_available, sidebar_transparency_preview,
};

use crate::rows::{Row, choice, named, number, slider, switch};
use crate::{Group, pictures};

pub fn page(app: &App, cx: &Cx<App>) -> Vec<Group> {
    let mut appearance = vec![
        pictures::color_mode(app, cx),
        pictures::theme(app, cx, false),
        pictures::theme(app, cx, true),
    ];
    if sidebar_transparency_available() {
        let shown = sidebar_transparency_preview(app).unwrap_or(app[&FILES].settings().sidebar_transparency);
        let is_solid = shown == 0 || cx.system_reduced_transparency();
        let mut transparency = slider(
            app,
            "Transparency",
            SIDEBAR_TRANSPARENCY,
            |percent| format!("{percent:.0}%"),
            (
                |s| f64::from(s.sidebar_transparency),
                |s, value| s.sidebar_transparency = value.round() as u8,
            ),
            (
                |app| sidebar_transparency_preview(app).map(f64::from),
                |app, value| preview_sidebar_transparency(app, value.map(|v| v.round() as u8)),
            ),
        );
        if cx.system_reduced_transparency() {
            transparency = transparency.about("Off while macOS reduces transparency.");
        }
        appearance.push(transparency);
        appearance.push(switch(app, "Panes too", |s| s.panes_too, |s, on| s.panes_too = on).disabled(is_solid));
        if blur_available() {
            let blur = slider(
                app,
                "Blur",
                BLUR,
                |points| match points {
                    0.0 => "Sharp".into(),
                    ..=32.0 => "Soft".into(),
                    _ => "More".into(),
                },
                (|s| f64::from(s.blur), |s, value| s.blur = value.round() as u8),
                (
                    |app| blur_preview(app).map(f64::from),
                    |app, value| preview_blur(app, value.map(|v| v.round() as u8)),
                ),
            );
            appearance.push(blur.disabled(is_solid));
        }
    }
    appearance.extend([
        zoom(app).about("Everything in the window."),
        named(
            app,
            "Interface font",
            fonts,
            |s| s.interface_font.clone(),
            |s, font| s.interface_font = font.into(),
        )
        .searched(),
    ]);
    let text = vec![
        named(
            app,
            "Font",
            fonts,
            |s| s.terminal_font.clone(),
            |s, font| s.terminal_font = font.into(),
        )
        .searched(),
        number(
            app,
            "Size",
            FONT_SIZE,
            |s| s.terminal_font_size,
            |s, size| s.terminal_font_size = size,
        ),
        number(
            app,
            "Weight",
            FONT_WEIGHT,
            |s| s.terminal_font_weight.into(),
            |s, weight| s.terminal_font_weight = weight as u16,
        ),
        number(
            app,
            "Weight of bold text",
            FONT_WEIGHT,
            |s| s.terminal_font_weight_bold.into(),
            |s, weight| s.terminal_font_weight_bold = weight as u16,
        ),
        number(
            app,
            "Line height",
            LINE_HEIGHT,
            |s| s.terminal_line_height,
            |s, height| s.terminal_line_height = height,
        ),
        number(
            app,
            "Cell width",
            CELL_WIDTH,
            |s| s.terminal_cell_width,
            |s, width| s.terminal_cell_width = width,
        ),
        switch(
            app,
            "Ligatures",
            |s| s.terminal_ligatures,
            |s, on| s.terminal_ligatures = on,
        ),
        switch(
            app,
            "Right-to-left text",
            |s| s.terminal_right_to_left,
            |s, on| s.terminal_right_to_left = on,
        )
        .about("Shows it in reading order."),
        number(
            app,
            "Minimum contrast",
            CONTRAST,
            |s| s.terminal_minimum_contrast,
            |s, contrast| s.terminal_minimum_contrast = contrast,
        )
        .about("1 leaves the colors of a program as they are."),
    ];
    let terminal = vec![
        number(
            app,
            "Scroll speed",
            SCROLL_SPEED,
            |s| s.terminal_scroll_speed,
            |s, speed| s.terminal_scroll_speed = speed,
        ),
        switch(
            app,
            "Scrollbar",
            |s| s.terminal_scrollbar,
            |s, on| s.terminal_scrollbar = on,
        ),
        switch(
            app,
            "Copy on select",
            |s| s.copy_on_select,
            |s, on| s.copy_on_select = on,
        ),
        switch(
            app,
            "Programs write the clipboard",
            |s| s.clipboard_write,
            |s, on| s.clipboard_write = on,
        ),
        choice(
            app,
            "Option key as Alt",
            &[
                (OptionKey::On, "Both"),
                (OptionKey::Left, "Left"),
                (OptionKey::Right, "Right"),
                (OptionKey::Off, "Neither"),
                (OptionKey::Auto, "By keyboard layout"),
            ],
            |s| s.option_key,
            |s, key| s.option_key = key,
        )
        .about("Programs in a terminal get Alt; an Option key that isn't Alt types characters."),
    ];
    vec![
        ("Appearance", appearance),
        ("Terminal text", text),
        ("Terminal", terminal),
    ]
}

/// In tenths, as the menu bar changes it.
fn zoom(app: &App) -> Row {
    let percent = |zoom: f64| format!("{}%", (zoom * 100.).round());
    named(
        app,
        "Zoom",
        move |_| (5..=30).map(|tenths| percent(f64::from(tenths) / 10.)).collect(),
        move |s| percent(s.zoom),
        |s, chosen| {
            if let Ok(percent) = chosen.trim_end_matches('%').parse::<f64>() {
                s.zoom = percent / 100.;
            }
        },
    )
}

/// The app's own, then those of this computer.
fn fonts(_: &App) -> Vec<String> {
    let own = [SANS, MONO, GEIST_MONO];
    let others = installed_families().iter().map(|family| family.name());
    let others = others.filter(|name| !own.contains(name));
    own.into_iter().chain(others).map(str::to_string).collect()
}
