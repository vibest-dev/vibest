# gpui_platform_apple, changed by vibest

This is `gpui_platform_apple` 0.3.0 from crates.io (https://github.com/zed-industries/gpui, commit
`531fd5df2f7fb9c6f8406f885c5254dfa5755ba9`, `crates/gpui_platform_apple`), Copyright 2022 - 2025 Zed Industries, Inc.,
under the Apache License 2.0 (`LICENSE-APACHE`). `[patch.crates-io]` in `apps/vibest-desktop/Cargo.toml` puts it in place
of the published crate. `Cargo.lock`, `Cargo.toml.orig` and `.cargo_vcs_info.json` of the package are left out.

## What is changed

What frosted glass needs, and one change to when a window draws. Every changed place in an upstream file has a comment
that starts with `vibest:`.

- `src/glass.rs` (new): `tint`, the fill that marks a glass surface; `join`, which puts a surface back together that GPUI
  has split into pieces; and the blur behind it.
- `src/shaders.metal`: the blur's shaders, at the end of the file.
- `src/metal_renderer.rs`:
  - `render_frame` draws the scene that `glass::join` makes when there is glass in it.
  - `draw_primitives_to_texture` ends the render pass at each glass quad, blurs, and starts another. The start of a pass
    is moved into `begin_pass`, `draw_opaque_quads` takes a range, and `new_command_encoder_for_texture` can keep the
    texture.
  - `configure_layer` lets the renderer read the window's drawable in every build.
- `src/gpui_platform_apple.rs`: `pub mod glass`.
- `src/display_link.rs`: `DisplayLinkFrames` draws each tick from the main queue, behind the work already waiting there,
  as herdr-app does (https://github.com/herdrdev/herdr-app/pull/1755). `Cargo.toml` turns on dispatch2's `objc2` for it.
- `build.rs`: asks for gpui's folder from the vibest-desktop workspace, because this copy is excluded from it.

Marking a surface with a hue that a grey does not show is Monocode's idea (https://github.com/hardbeat920/monocode, MIT,
Copyright (c) 2026 Nick). The code is not taken from there.

## Moving to a newer version

1. Print the whole change: unpack https://static.crates.io/crates/gpui_platform_apple/gpui_platform_apple-0.3.0.crate and
   run `diff -ru <unpacked folder> apps/vibest-desktop/vendor/gpui_platform_apple`.
2. Replace the upstream files with those of the new published crate and apply the change to them. The part that needs a
   look is `draw_primitives_to_texture`: whatever it draws ahead of the paint order has to stop at the next glass quad.
3. Compare `Window::insert_quad` in `src/window.rs` of the old and the new `gpui`. It splits a fill with round corners into
   pieces with the same bounds and fill and a content mask each, and `glass::join` relies on that. It also relies on
   `Scene::replay` painting one operation of a scene again.
4. Set the same version in `crates/app/Cargo.toml` and run `cargo test`; `crates/app/tests/glass.rs` draws the blur.

When GPUI can blur what is behind a quad by itself, delete this folder and the patch, and set the fill in
`crates/app/src/glass.rs` GPUI's way.
