//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/vt.rs), Apache-2.0.
//! Changed by vibest: a file of its own, and an image's pixels are RGBA.
//!
//! The images programs put on the screen with the kitty graphics protocol.

use super::Vt;
use ghostty_sys::*;
use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::OnceLock;

/// One kitty graphics image on screen, in cells of the viewport.
#[derive(Clone, Debug, PartialEq)]
pub struct Placement {
    pub image: u32,
    /// Changes whenever the image's pixels do (cache key). None while the terminal does not have the image: this is the
    /// place that the program left for it.
    pub generation: Option<u64>,
    pub col: i32,
    pub row: i32,
    pub width: u32,
    pub height: u32,
    pub source: [u32; 4],
    pub offset: [u32; 2],
    /// Placeholder geometry uses integer cells; the view may use fractional cells.
    pub cell_pixels: Option<[u32; 2]>,
    pub z: i32,
}

impl Placement {
    pub fn pixel_geometry(&self, cell_width: f32, cell_height: f32, scale: f32) -> [f32; 4] {
        // Direct placements use device pixels, while placeholders scale with the cell.
        let [sx, sy] = self.cell_pixels.map_or([1.0 / scale; 2], |[w, h]| {
            [cell_width / w as f32, cell_height / h as f32]
        });
        [
            self.col as f32 * cell_width + self.offset[0] as f32 * sx,
            self.row as f32 * cell_height + self.offset[1] as f32 * sy,
            self.width as f32 * sx,
            self.height as f32 * sy,
        ]
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct KittyVirtualPlacementSpec {
    image_id: u32,
    placement_id: u32,
    columns: u32,
    rows: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct KittyVirtualCell {
    x: u16,
    y: u16,
    image_id_low: u32,
    image_id_high: Option<u32>,
    placement_id: u32,
    row: Option<u32>,
    col: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct KittyVirtualRun {
    x: u16,
    y: u16,
    image_id_low: u32,
    image_id_high: Option<u32>,
    placement_id: u32,
    row: u32,
    col: u32,
    width: u32,
}

static KITTY_PLACEHOLDER_DIACRITICS: OnceLock<HashMap<u32, u32>> = OnceLock::new();

fn kitty_virtual_cell(x: u16, y: u16, grid_ref: &GhosttyGridRef) -> Option<KittyVirtualCell> {
    let mut graphemes = vec![0u32; 4];
    let mut len = 0;
    let mut style = GhosttyStyle {
        size: std::mem::size_of::<GhosttyStyle>(),
        ..Default::default()
    };
    unsafe {
        let result = ghostty_grid_ref_graphemes(grid_ref, graphemes.as_mut_ptr(), graphemes.len(), &mut len);
        if result == GHOSTTY_OUT_OF_SPACE {
            graphemes.resize(len, 0);
            if ghostty_grid_ref_graphemes(grid_ref, graphemes.as_mut_ptr(), graphemes.len(), &mut len)
                != GHOSTTY_SUCCESS
            {
                return None;
            }
        } else if result != GHOSTTY_SUCCESS {
            return None;
        }
        if len == 0 || graphemes[0] != 0x10eeee {
            return None;
        }
        if ghostty_grid_ref_style(grid_ref, &mut style) != GHOSTTY_SUCCESS {
            return None;
        }
    }
    graphemes.truncate(len);
    Some(KittyVirtualCell {
        x,
        y,
        image_id_low: kitty_placeholder_color_to_id(style.fg_color),
        image_id_high: graphemes
            .get(3)
            .and_then(|c| kitty_placeholder_diacritic_index(*c))
            .filter(|high| *high <= 255),
        placement_id: kitty_placeholder_color_to_id(style.underline_color),
        row: graphemes.get(1).and_then(|c| kitty_placeholder_diacritic_index(*c)),
        col: graphemes.get(2).and_then(|c| kitty_placeholder_diacritic_index(*c)),
    })
}

fn kitty_placeholder_color_to_id(color: GhosttyStyleColor) -> u32 {
    unsafe {
        match color.tag {
            GHOSTTY_STYLE_COLOR_PALETTE => u32::from(color.value.palette),
            GHOSTTY_STYLE_COLOR_RGB => {
                let rgb = color.value.rgb;
                (u32::from(rgb.r) << 16) | (u32::from(rgb.g) << 8) | u32::from(rgb.b)
            }
            _ => 0,
        }
    }
}

/// The place of a run whose image is not here. Its source counts in cells, so that the runs of one image join.
fn kitty_virtual_place(run: KittyVirtualRun, cell_width: u32, cell_height: u32) -> Placement {
    Placement {
        image: run.image_id(),
        generation: None,
        col: i32::from(run.x),
        row: i32::from(run.y),
        width: run.width * cell_width,
        height: cell_height,
        source: [run.col, run.row, run.width, 1],
        offset: [0, 0],
        cell_pixels: Some([cell_width, cell_height]),
        z: -1,
    }
}

fn kitty_virtual_placement_geometry(
    run: KittyVirtualRun,
    spec: KittyVirtualPlacementSpec,
    image_width: u32,
    image_height: u32,
    cell_width: u32,
    cell_height: u32,
    generation: u64,
) -> Option<Placement> {
    if image_width == 0 || image_height == 0 {
        return None;
    }
    let cols = if spec.columns == 0 {
        image_width.div_ceil(cell_width)
    } else {
        spec.columns
    };
    let rows = if spec.rows == 0 {
        image_height.div_ceil(cell_height)
    } else {
        spec.rows
    };
    if run.col >= cols || run.row >= rows {
        return None;
    }
    let (grid_width, grid_height) = (
        f64::from(cols) * f64::from(cell_width),
        f64::from(rows) * f64::from(cell_height),
    );
    let scale = (grid_width / f64::from(image_width)).min(grid_height / f64::from(image_height));
    let (image_left, image_top) = (
        (grid_width - f64::from(image_width) * scale) / 2.0,
        (grid_height - f64::from(image_height) * scale) / 2.0,
    );
    let (left, top) = (
        f64::from(run.col) * f64::from(cell_width),
        f64::from(run.row) * f64::from(cell_height),
    );
    let (right, bottom) = (
        f64::from((run.col + run.width).min(cols)) * f64::from(cell_width),
        top + f64::from(cell_height),
    );
    let (x0, y0) = (left.max(image_left), top.max(image_top));
    let (x1, y1) = (
        right.min(image_left + f64::from(image_width) * scale),
        bottom.min(image_top + f64::from(image_height) * scale),
    );
    if x1 <= x0 || y1 <= y0 {
        return None;
    }
    let sx0 = (((x0 - image_left) / scale).round() as u32).min(image_width - 1);
    let sy0 = (((y0 - image_top) / scale).round() as u32).min(image_height - 1);
    let sx1 = (((x1 - image_left) / scale).round() as u32).clamp(sx0 + 1, image_width);
    let sy1 = (((y1 - image_top) / scale).round() as u32).clamp(sy0 + 1, image_height);
    // Round shared edges, not slice lengths, so neighboring runs meet exactly.
    let width = (x1.round() - x0.round()) as u32;
    let height = (y1.round() - y0.round()) as u32;
    if width == 0 || height == 0 {
        return None;
    }
    Some(Placement {
        image: spec.image_id,
        generation: Some(generation),
        col: i32::from(run.x),
        row: i32::from(run.y),
        width,
        height,
        source: [sx0, sy0, sx1 - sx0, sy1 - sy0],
        offset: [(x0.round() - left) as u32, (y0.round() - top) as u32],
        cell_pixels: Some([cell_width, cell_height]),
        // Ghostty gives placeholder images a fixed layer, ignoring the virtual placement's z.
        z: -1,
    })
}

pub fn is_kitty_placeholder_diacritic(c: char) -> bool {
    kitty_placeholder_diacritic_index(u32::from(c)).is_some()
}

pub(super) fn kitty_placeholder_diacritic_index(codepoint: u32) -> Option<u32> {
    let map = KITTY_PLACEHOLDER_DIACRITICS.get_or_init(|| {
        // Reuse Ghostty's vendored table so this decodes the same placeholder
        // row/column diacritics that libghostty accepts.
        let source = include_str!("../../../../vendor/ghostty/src/terminal/kitty/graphics_unicode.zig");
        let mut map = HashMap::new();
        let mut in_table = false;
        for line in source.lines() {
            let line = line.trim();
            if line.starts_with("const diacritics:") {
                in_table = true;
                continue;
            }
            if !in_table {
                continue;
            }
            if line == "};" {
                break;
            }
            let Some(hex) = line.strip_prefix("0x").and_then(|value| value.strip_suffix(',')) else {
                continue;
            };
            if let Ok(value) = u32::from_str_radix(hex, 16) {
                map.insert(value, map.len() as u32);
            }
        }
        map
    });
    map.get(&codepoint).copied()
}

impl KittyVirtualRun {
    fn from_cell(cell: KittyVirtualCell) -> Self {
        Self {
            x: cell.x,
            y: cell.y,
            image_id_low: cell.image_id_low,
            image_id_high: cell.image_id_high,
            placement_id: cell.placement_id,
            row: cell.row.unwrap_or(0),
            col: cell.col.unwrap_or(0),
            width: 1,
        }
    }

    fn append(&mut self, cell: KittyVirtualCell) -> bool {
        if self.image_id_low != cell.image_id_low
            || self.placement_id != cell.placement_id
            || cell.row.is_some_and(|row| row != self.row)
            || cell.col.is_some_and(|col| col != self.col + self.width)
            || cell.image_id_high.is_some_and(|high| Some(high) != self.image_id_high)
        {
            return false;
        }
        self.width += 1;
        true
    }

    fn image_id(self) -> u32 {
        self.image_id_low | (self.image_id_high.unwrap_or(0) << 24)
    }
}

impl Vt {
    /// Images from the last painted frame stay visible while the program redraws.
    pub fn placements_for_paint(&mut self) -> &[Placement] {
        if self.shared.held_since.is_none() {
            self.drawn_placements = self.placements();
        }
        &self.drawn_placements
    }

    /// Visible kitty graphics placements, bottom layer first.
    pub fn placements(&self) -> Vec<Placement> {
        if let Some(placements) = self.placements_cache.borrow().as_ref() {
            return placements.clone();
        }
        let mut out = Vec::new();
        unsafe {
            let mut g: GhosttyKittyGraphics = std::ptr::null_mut();
            if ghostty_terminal_get(
                self.term,
                GHOSTTY_TERMINAL_DATA_KITTY_GRAPHICS,
                &mut g as *mut _ as *mut c_void,
            ) != GHOSTTY_SUCCESS
                || g.is_null()
            {
                return out;
            }
            let mut it: GhosttyKittyGraphicsPlacementIterator = std::ptr::null_mut();
            if ghostty_kitty_graphics_placement_iterator_new(std::ptr::null(), &mut it) != GHOSTTY_SUCCESS {
                return out;
            }
            let mut specs = Vec::new();
            if ghostty_kitty_graphics_get(
                g,
                GHOSTTY_KITTY_GRAPHICS_DATA_PLACEMENT_ITERATOR,
                &mut it as *mut _ as *mut c_void,
            ) == GHOSTTY_SUCCESS
            {
                while ghostty_kitty_graphics_placement_next(it) {
                    let (mut id, mut z, mut virt) = (0u32, 0i32, false);
                    ghostty_kitty_graphics_placement_get(
                        it,
                        GHOSTTY_KITTY_GRAPHICS_PLACEMENT_DATA_IMAGE_ID,
                        &mut id as *mut _ as *mut c_void,
                    );
                    ghostty_kitty_graphics_placement_get(
                        it,
                        GHOSTTY_KITTY_GRAPHICS_PLACEMENT_DATA_Z,
                        &mut z as *mut _ as *mut c_void,
                    );
                    ghostty_kitty_graphics_placement_get(
                        it,
                        GHOSTTY_KITTY_GRAPHICS_PLACEMENT_DATA_IS_VIRTUAL,
                        &mut virt as *mut _ as *mut c_void,
                    );
                    let img = ghostty_kitty_graphics_image(g, id);
                    if virt {
                        let (mut placement_id, mut columns, mut rows) = (0u32, 0u32, 0u32);
                        ghostty_kitty_graphics_placement_get(
                            it,
                            GHOSTTY_KITTY_GRAPHICS_PLACEMENT_DATA_PLACEMENT_ID,
                            &mut placement_id as *mut _ as *mut c_void,
                        );
                        ghostty_kitty_graphics_placement_get(
                            it,
                            GHOSTTY_KITTY_GRAPHICS_PLACEMENT_DATA_COLUMNS,
                            &mut columns as *mut _ as *mut c_void,
                        );
                        ghostty_kitty_graphics_placement_get(
                            it,
                            GHOSTTY_KITTY_GRAPHICS_PLACEMENT_DATA_ROWS,
                            &mut rows as *mut _ as *mut c_void,
                        );
                        specs.push(KittyVirtualPlacementSpec {
                            image_id: id,
                            placement_id,
                            columns,
                            rows,
                        });
                        continue;
                    }
                    if img.is_null() {
                        continue;
                    }
                    let mut info = GhosttyKittyGraphicsPlacementRenderInfo {
                        size: std::mem::size_of::<GhosttyKittyGraphicsPlacementRenderInfo>(),
                        ..Default::default()
                    };
                    if ghostty_kitty_graphics_placement_render_info(it, img, self.term, &mut info) != GHOSTTY_SUCCESS
                        || !info.viewport_visible
                    {
                        continue;
                    }
                    let mut generation = 0u64;
                    ghostty_kitty_graphics_image_get(
                        img,
                        GHOSTTY_KITTY_IMAGE_DATA_GENERATION,
                        &mut generation as *mut _ as *mut c_void,
                    );
                    let mut offset = [0u32; 2];
                    ghostty_kitty_graphics_placement_get(
                        it,
                        GHOSTTY_KITTY_GRAPHICS_PLACEMENT_DATA_X_OFFSET,
                        &mut offset[0] as *mut _ as *mut c_void,
                    );
                    ghostty_kitty_graphics_placement_get(
                        it,
                        GHOSTTY_KITTY_GRAPHICS_PLACEMENT_DATA_Y_OFFSET,
                        &mut offset[1] as *mut _ as *mut c_void,
                    );
                    // Ghostty sizes placements using offsets clamped to the first cell.
                    offset[0] = offset[0].min(self.shared.size.cell_width.saturating_sub(1));
                    offset[1] = offset[1].min(self.shared.size.cell_height.saturating_sub(1));
                    out.push(Placement {
                        image: id,
                        generation: Some(generation),
                        col: info.viewport_col,
                        row: info.viewport_row,
                        width: info.pixel_width,
                        height: info.pixel_height,
                        source: [info.source_x, info.source_y, info.source_width, info.source_height],
                        offset,
                        cell_pixels: None,
                        z,
                    });
                }
            }
            ghostty_kitty_graphics_placement_iterator_free(it);
            out.extend(self.kitty_virtual_image_placements(g, &specs));
        }
        out.sort_by_key(|p| p.z);
        *self.placements_cache.borrow_mut() = Some(out.clone());
        out
    }

    fn kitty_virtual_image_placements(
        &self,
        graphics: GhosttyKittyGraphics,
        specs: &[KittyVirtualPlacementSpec],
    ) -> Vec<Placement> {
        let (mut width, mut height) = (0u32, 0u32);
        unsafe {
            ghostty_terminal_get(
                self.term,
                GHOSTTY_TERMINAL_DATA_WIDTH_PX,
                &mut width as *mut _ as *mut c_void,
            );
            ghostty_terminal_get(
                self.term,
                GHOSTTY_TERMINAL_DATA_HEIGHT_PX,
                &mut height as *mut _ as *mut c_void,
            );
        }
        let cell_width = (width / u32::from(self.cols.max(1))).max(1);
        let cell_height = (height / u32::from(self.rows.max(1))).max(1);
        let mut runs = Vec::new();
        for y in 0..self.rows {
            let Some(first) = self.grid_ref(GHOSTTY_POINT_TAG_VIEWPORT, 0, u32::from(y)) else {
                continue;
            };
            let mut row = GhosttyRow::default();
            let mut placeholders = false;
            unsafe {
                ghostty_grid_ref_row(&first, &mut row);
                ghostty_row_get(
                    row,
                    GHOSTTY_ROW_DATA_KITTY_VIRTUAL_PLACEHOLDER,
                    &mut placeholders as *mut _ as *mut c_void,
                );
            }
            if !placeholders {
                continue;
            }
            let mut current: Option<KittyVirtualRun> = None;
            for x in 0..self.cols {
                let cell = self
                    .grid_ref(GHOSTTY_POINT_TAG_VIEWPORT, x, u32::from(y))
                    .and_then(|grid_ref| kitty_virtual_cell(x, y, &grid_ref));
                match cell {
                    Some(cell) => {
                        if let Some(run) = current.as_mut() {
                            if run.append(cell) {
                                continue;
                            }
                            runs.push(*run);
                        }
                        current = Some(KittyVirtualRun::from_cell(cell));
                    }
                    None => {
                        if let Some(run) = current.take() {
                            runs.push(run);
                        }
                    }
                }
            }
            if let Some(run) = current {
                runs.push(run);
            }
        }
        let mut placements = Vec::new();
        for run in runs {
            let id = run.image_id();
            let image = unsafe { ghostty_kitty_graphics_image(graphics, id) };
            let placement = if image.is_null() {
                Some(kitty_virtual_place(run, cell_width, cell_height))
            } else {
                let spec = specs.iter().find(|spec| {
                    spec.image_id == id && (run.placement_id == 0 || spec.placement_id == run.placement_id)
                });
                let (mut image_width, mut image_height, mut generation) = (0u32, 0u32, 0u64);
                unsafe {
                    ghostty_kitty_graphics_image_get(
                        image,
                        GHOSTTY_KITTY_IMAGE_DATA_WIDTH,
                        &mut image_width as *mut _ as *mut c_void,
                    );
                    ghostty_kitty_graphics_image_get(
                        image,
                        GHOSTTY_KITTY_IMAGE_DATA_HEIGHT,
                        &mut image_height as *mut _ as *mut c_void,
                    );
                    ghostty_kitty_graphics_image_get(
                        image,
                        GHOSTTY_KITTY_IMAGE_DATA_GENERATION,
                        &mut generation as *mut _ as *mut c_void,
                    );
                }
                spec.and_then(|spec| {
                    kitty_virtual_placement_geometry(
                        run,
                        *spec,
                        image_width,
                        image_height,
                        cell_width,
                        cell_height,
                        generation,
                    )
                })
            };
            let Some(placement) = placement else {
                continue;
            };

            // Extend the slice ending right above with the same source columns: one
            // sprite per image, as sprites meeting at a row edge show seams.
            let bottom = |p: &Placement| {
                i64::from(p.row) * i64::from(cell_height) + i64::from(p.offset[1]) + i64::from(p.height)
            };
            let top = i64::from(placement.row) * i64::from(cell_height) + i64::from(placement.offset[1]);
            let above = placements.iter_mut().find(|p: &&mut Placement| {
                (p.image, p.generation, p.col, p.width, p.offset[0], p.cell_pixels)
                    == (
                        placement.image,
                        placement.generation,
                        placement.col,
                        placement.width,
                        placement.offset[0],
                        placement.cell_pixels,
                    )
                    && (p.source[0], p.source[2], p.source[1] + p.source[3])
                        == (placement.source[0], placement.source[2], placement.source[1])
                    && bottom(p) == top
            });
            match above {
                Some(p) => {
                    p.height += placement.height;
                    p.source[3] += placement.source[3];
                }
                None => placements.push(placement),
            }
        }
        placements
    }

    /// An image's pixels as RGBA, cropped to `source`.
    pub fn image_rgba(&self, id: u32, source: [u32; 4]) -> Option<(u32, u32, Vec<u8>)> {
        unsafe {
            let mut g: GhosttyKittyGraphics = std::ptr::null_mut();
            ghostty_terminal_get(
                self.term,
                GHOSTTY_TERMINAL_DATA_KITTY_GRAPHICS,
                &mut g as *mut _ as *mut c_void,
            );
            let img = (!g.is_null())
                .then(|| ghostty_kitty_graphics_image(g, id))
                .filter(|i| !i.is_null())?;
            let (mut w, mut h, mut fmt) = (0u32, 0u32, GHOSTTY_KITTY_IMAGE_FORMAT_RGBA);
            let (mut ptr, mut len): (*const u8, usize) = (std::ptr::null(), 0);
            ghostty_kitty_graphics_image_get(img, GHOSTTY_KITTY_IMAGE_DATA_WIDTH, &mut w as *mut _ as *mut c_void);
            ghostty_kitty_graphics_image_get(img, GHOSTTY_KITTY_IMAGE_DATA_HEIGHT, &mut h as *mut _ as *mut c_void);
            ghostty_kitty_graphics_image_get(img, GHOSTTY_KITTY_IMAGE_DATA_FORMAT, &mut fmt as *mut _ as *mut c_void);
            if ghostty_kitty_graphics_image_get(
                img,
                GHOSTTY_KITTY_IMAGE_DATA_DATA_PTR,
                &mut ptr as *mut _ as *mut c_void,
            ) != GHOSTTY_SUCCESS
                || ptr.is_null()
            {
                return None;
            }
            ghostty_kitty_graphics_image_get(
                img,
                GHOSTTY_KITTY_IMAGE_DATA_DATA_LEN,
                &mut len as *mut _ as *mut c_void,
            );
            let px = std::slice::from_raw_parts(ptr, len);
            let bpp = match fmt {
                GHOSTTY_KITTY_IMAGE_FORMAT_RGB => 3,
                GHOSTTY_KITTY_IMAGE_FORMAT_GRAY_ALPHA => 2,
                GHOSTTY_KITTY_IMAGE_FORMAT_GRAY => 1,
                _ => 4,
            };
            let [sx, sy, sw, sh] = source;
            let (sw, sh) = (sw.min(w.saturating_sub(sx)), sh.min(h.saturating_sub(sy)));
            if sw == 0 || sh == 0 {
                return None;
            }
            let mut out = Vec::with_capacity((sw * sh * 4) as usize);
            for y in sy..sy + sh {
                for x in sx..sx + sw {
                    let i = ((y * w + x) as usize) * bpp;
                    let p = px.get(i..i + bpp)?;
                    let (r, g, b, a) = match bpp {
                        4 => (p[0], p[1], p[2], p[3]),
                        3 => (p[0], p[1], p[2], 255),
                        2 => (p[0], p[0], p[0], p[1]),
                        _ => (p[0], p[0], p[0], 255),
                    };
                    out.extend_from_slice(&[r, g, b, a]);
                }
            }
            Some((sw, sh, out))
        }
    }
}
