//! Frosted glass: the blur the vendored renderer draws, offscreen with Metal, and what the theme's glass does to text.

use std::cell::RefCell;
use std::io::Write as _;
use std::sync::Arc;

use gpui_kit::base::{Root, Theme as BaseTheme};
use gpui_kit::component::{Theme as Kit, ThemeMode};
use gpui_kit::{
    AppContext, BoxShadow, Context, Div, EmptyView, HeadlessAppContext, Hsla, IntoElement, NoopTextSystem,
    ParentElement, PlatformHeadlessRenderer, Render, Rgba, Styled, TestAppContext, Window, black, div, px, size, white,
};
use gpui_platform_apple::glass::tint;
use gpui_platform_apple::metal_renderer::MetalHeadlessRenderer;
use vibest_desktop::style::{self, color, palette};
use vibest_desktop::{glass, theme::Palette};

/// What the window shows, painted as views paint: through elements, so that GPUI splits round fills into pieces.
struct Canvas(Box<dyn Fn() -> Vec<Div>>);

impl Render for Canvas {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div().size_full().bg(white()).children((self.0)())
    }
}

/// A rectangle at x, y with a width and a height, in pixels.
fn rect([x, y, width, height]: [f32; 4], fill: Hsla) -> Div {
    div()
        .absolute()
        .left(px(x))
        .top(px(y))
        .w(px(width))
        .h(px(height))
        .bg(fill)
}

/// A floating surface that covers half of what is behind it with black.
fn surface(bounds: [f32; 4], blur: f32) -> Div {
    rect(bounds, tint(black().alpha(0.5), blur)).rounded(px(16.))
}

#[test]
fn a_glass_surface_blurs_only_what_is_under_it_inside_its_corners() {
    let renderer = match MetalHeadlessRenderer::new() {
        Ok(renderer) => RefCell::new(Some(renderer)),
        // Only a machine without a GPU may leave the blur undrawn, and it says so past the test harness's capture.
        Err(error) if format!("{error:#}").contains("Metal device") => {
            writeln!(
                std::io::stderr(),
                "NOT CHECKED: no Metal device, so the glass was not drawn"
            )
            .unwrap();
            return;
        }
        Err(error) => panic!("{error:#}"),
    };
    let mut cx = HeadlessAppContext::with_platform(Arc::new(NoopTextSystem), Arc::new(()), move || {
        Ok(renderer
            .take()
            .map(|renderer| Box::new(renderer) as Box<dyn PlatformHeadlessRenderer>))
    });
    let window = cx
        .open_window(size(px(200.), px(100.)), |_, cx| cx.new(|_| Canvas(Box::new(Vec::new))))
        .unwrap();
    cx.simulate_window_scale_factor_change(window.into(), 1.);
    // The red of a pixel of a white window with the given things in it.
    let mut draw = |things: Box<dyn Fn() -> Vec<Div>>| {
        window
            .update(&mut cx, |canvas, _, cx| {
                canvas.0 = things;
                cx.notify();
            })
            .unwrap();
        let image = cx.capture_screenshot(window.into()).unwrap();
        move |x, y| i32::from(image.get_pixel(x, y).0[0])
    };

    // Black on the left of x = 100, and a surface over the edge between it and the white.
    let edge = || vec![rect([0., 0., 100., 100.], black()), surface([96., 20., 60., 60.], 8.)];
    let glass = draw(Box::new(edge));
    let near_edge = glass(98, 50);
    assert!(
        (30..=70).contains(&near_edge),
        "white is blurred over the black and tinted: {near_edge}"
    );
    let on_white = glass(140, 50);
    assert!(
        (124..=130).contains(&on_white),
        "far from the edge only the tint shows: {on_white}"
    );
    assert_eq!(
        (glass(94, 50), glass(160, 50)),
        (0, 255),
        "outside the surface nothing changes"
    );
    assert_eq!(glass(96, 20), 0, "nor outside its rounded corner");

    // An opaque rectangle above the glass is sharp, and is not in the blur beside it.
    let covered = draw(Box::new(move || {
        let mut things = edge();
        things.push(rect([130., 45., 10., 10.], black()));
        things
    }));
    assert_eq!(covered(135, 50), 0);
    assert_eq!((covered(128, 50), covered(142, 50)), (glass(128, 50), glass(142, 50)));

    // Kit fades a surface in through its opacity: the blur comes with it.
    let fading = draw(Box::new(|| {
        vec![
            rect([0., 0., 100., 100.], black()),
            surface([96., 20., 60., 60.], 8.).opacity(0.1),
        ]
    }))(98, 50);
    assert!(
        (3..=20).contains(&fading),
        "a tenth of the way in, a tenth of the blur: {fading}"
    );

    // Over plain white a surface is even from edge to edge: the pieces GPUI paints it in do not show. One that lies
    // over it blurs and covers it once more, and is as even.
    let stacked = draw(Box::new(|| {
        vec![surface([20., 10., 160., 80.], 4.), surface([60., 25., 80., 50.], 4.)]
    }));
    for (x, y) in (21..60).map(|x| (x, 50)).chain((11..25).map(|y| (100, y))) {
        let below = stacked(x, y);
        assert!((126..=129).contains(&below), "{below} at {x}, {y}");
    }
    for (x, y) in (61..139).map(|x| (x, 50)).chain((26..74).map(|y| (100, y))) {
        let above = stacked(x, y);
        assert!((62..=66).contains(&above), "{above} at {x}, {y}");
    }

    // GPUI orders each piece by what that piece covers. However much lies under the middle, or under the bottom edge
    // alone, all of it is behind the surface and what is painted on the surface is not. Rectangles alone would share
    // one place in the order, so each block has a shadow, which it covers.
    let mut piled = |middle: usize, bottom: usize| {
        draw(Box::new(move || {
            let shadow = || vec![BoxShadow::new(px(0.), px(0.), black())];
            let pile = |depth: usize, bounds| (0..depth).map(move |_| rect(bounds, black()).shadow(shadow()));
            pile(middle, [60., 40., 20., 20.])
                .chain(pile(bottom, [100., 78., 20., 10.]))
                .chain([surface([40., 20., 100., 60.], 8.), rect([120., 45., 10., 10.], white())])
                .collect()
        }))
    };
    let (flat, deep) = (piled(1, 1), piled(3, 6));
    let blurred = flat(70, 50);
    assert!(
        (10..=117).contains(&blurred),
        "black is blurred over the white: {blurred}"
    );
    assert_eq!(flat(125, 50), 255, "what is on the surface is sharp");
    for (x, y) in (0..200).flat_map(|x| (0..100).map(move |y| (x, y))) {
        assert_eq!(deep(x, y), flat(x, y), "at {x}, {y}");
    }
}

/// The WCAG contrast ratio of two opaque colours.
fn contrast(a: Hsla, b: Hsla) -> f32 {
    let luminance = |c: Hsla| {
        let c = Rgba::from(c);
        let [r, g, b] = [c.r, c.g, c.b].map(|v| match v <= 0.04045 {
            true => v / 12.92,
            false => ((v + 0.055) / 1.055).powf(2.4),
        });
        0.2126 * r + 0.7152 * g + 0.0722 * b
    };
    let (a, b) = (luminance(a), luminance(b));
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

#[gpui_kit::test]
fn text_on_glass_is_readable_and_reduced_transparency_is_solid(cx: &mut TestAppContext) {
    cx.update(gpui_kit::init);
    let window = cx.open_window(size(px(100.), px(100.)), |window, cx| {
        let view = cx.new(|_| EmptyView);
        Root::new(view, window, cx)
    });
    cx.update_window(window.into(), |_, window, cx| {
        style::apply(window, cx);
        for mode in [ThemeMode::Light, ThemeMode::Dark] {
            Kit::change(mode, Some(window), cx);
            let p: &Palette = palette(cx);

            glass::apply(false, window, cx);
            for surface in [Kit::global(cx).popover, glass::chrome(cx)] {
                assert!(!surface.is_opaque());
                for behind in [white(), black()] {
                    let fill = behind.blend(surface);
                    let (text, muted) = (contrast(color(p.foreground), fill), contrast(color(p.muted), fill));
                    assert!(text >= 7., "{mode:?} text over {behind:?}: {text}");
                    assert!(muted >= 3., "{mode:?} muted text over {behind:?}: {muted}");
                }
            }
            // A table in a page's text is filled with this one, and does not float.
            assert_eq!(BaseTheme::global(cx).tokens.colors.surface, color(p.popover));

            glass::apply(true, window, cx);
            assert_eq!(Kit::global(cx).popover, color(p.popover));
            assert_eq!(glass::chrome(cx), color(p.chrome));

            for word in ["keyword", "string", "function"] {
                let code = Kit::global(cx).highlight_theme.style.syntax.style(word).unwrap();
                let read = contrast(code.color.unwrap(), color(p.background));
                assert!(read >= 3., "{mode:?} {word} in code: {read}");
            }
        }
    })
    .unwrap();
}
