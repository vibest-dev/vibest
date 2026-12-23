//! Frosted glass: the blur the vendored renderer draws, offscreen with Metal, and what the theme's glass does to text.

use std::io::Write as _;

use gpui_kit::base::{Root, Theme as BaseTheme};
use gpui_kit::component::{Theme as Kit, ThemeMode};
use gpui_kit::{
    AppContext, Bounds, ContentMask, Corners, DevicePixels, EmptyView, Hsla, PlatformHeadlessRenderer as _, Quad, Rgba,
    ScaledPixels, Scene, TestAppContext, black, point, px, size, white,
};
use gpui_platform_apple::glass::tint;
use gpui_platform_apple::metal_renderer::MetalHeadlessRenderer;
use vibest_desktop::style::{self, color, palette};
use vibest_desktop::{glass, theme::Palette};

/// A quad at x, y with a width and a height, in pixels.
fn quad([x, y, width, height]: [f32; 4], radius: f32, fill: Hsla) -> Quad {
    let bounds = Bounds::new(
        point(ScaledPixels(x), ScaledPixels(y)),
        size(ScaledPixels(width), ScaledPixels(height)),
    );
    Quad {
        bounds,
        content_mask: ContentMask { bounds },
        background: fill.into(),
        corner_radii: Corners::all(ScaledPixels(radius)),
        ..Quad::default()
    }
}

#[test]
fn a_glass_surface_blurs_only_what_is_under_it_inside_its_corners() {
    let mut renderer = match MetalHeadlessRenderer::new() {
        Ok(renderer) => renderer,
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
    // Black on the left and white on the right of x = 100, and over the edge between them the given quads.
    let mut draw = |over: &[Quad]| {
        let mut scene = Scene::default();
        scene.insert_primitive(quad([0., 0., 100., 100.], 0., black()));
        scene.insert_primitive(quad([100., 0., 100., 100.], 0., white()));
        for quad in over {
            scene.insert_primitive(*quad);
        }
        scene.finish();
        let image = renderer
            .render_scene_to_image(&scene, size(DevicePixels(200), DevicePixels(100)))
            .unwrap();
        move |x, y| i32::from(image.get_pixel(x, y).0[0])
    };
    let fill = tint(black().alpha(0.5), 8.);
    let surface = quad([96., 20., 60., 60.], 16., fill);

    let glass = draw(&[surface]);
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
    let covered = draw(&[surface, quad([130., 45., 10., 10.], 0., black())]);
    assert_eq!(covered(135, 50), 0);
    assert_eq!((covered(128, 50), covered(142, 50)), (glass(128, 50), glass(142, 50)));

    // Kit fades a surface in through its fill's alpha: the blur comes with it.
    let fading = draw(&[quad([96., 20., 60., 60.], 16., fill.opacity(0.1))])(98, 50);
    assert!(
        (3..=20).contains(&fading),
        "a tenth of the way in, a tenth of the blur: {fading}"
    );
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
        }
    })
    .unwrap();
}
