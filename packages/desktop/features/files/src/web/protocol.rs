//! JSON messages posted from our isolated-world script (`page.js` or the Linux developer-tools stand-in).

use serde_json::Value;
use vibest_state::comments::{FieldPlace, FieldSide, PageElement, PageShape, kind_for_tag, short_name};
use vibest_ui::marks::{HoverTarget, MarkShape};

/// Fingerprint of a marked element's markup, computed typography/colours/layout styles, and rounded size.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct ElementSnap {
    pub(super) markup: String,
    pub(super) style: String,
    pub(super) size: [i32; 2],
    pub(super) vw: i32,
}

impl ElementSnap {
    /// True when markup, style, or (at the same viewport width within 2 px) element size changed from `baseline`.
    pub(super) fn differs_from(&self, baseline: &Self) -> bool {
        self.markup != baseline.markup
            || self.style != baseline.style
            || ((self.vw - baseline.vw).abs() <= 2 && self.size != baseline.size)
    }
}

/// Message posted by `page.js` from our isolated content world.
pub(super) enum Said {
    Over {
        target: Option<HoverTarget>,
    },
    Kept(MarkSnapshot),
    Changed(MarkSnapshot),
    Missed {
        number: u64,
    },
    Places {
        at: [f32; 2],
        view: [f32; 2],
        marks: Vec<Placed>,
    },
    Peek {
        /// In page coordinates.
        rect: Option<[f32; 4]>,
    },
    Link {
        href: String,
    },
    Meta {
        url: String,
        title: Option<String>,
    },
}

/// Element details, bounding box, and field placement reported by `kept` or `changed`.
pub(super) struct MarkSnapshot {
    pub(super) number: u64,
    pub(super) about: PageElement,
    pub(super) rect: [f32; 4],
    pub(super) place: FieldPlace,
    pub(super) can_widen: bool,
    pub(super) can_narrow: bool,
    pub(super) shift: [f32; 2],
    pub(super) view: Option<[f32; 2]>,
    pub(super) snap: Option<ElementSnap>,
}

pub(super) struct Placed {
    pub(super) number: u64,
    pub(super) rect: Option<[f32; 4]>,
    pub(super) can_widen: bool,
    pub(super) snap: Option<ElementSnap>,
}

fn parse_f32_2(value: &Value) -> Option<[f32; 2]> {
    let arr = value.as_array()?;
    let x = arr.first()?.as_f64()? as f32;
    let y = arr.get(1)?.as_f64()? as f32;
    (x.is_finite() && y.is_finite()).then_some([x, y])
}

fn parse_f32_4(value: &Value) -> Option<[f32; 4]> {
    let arr = value.as_array()?;
    let [a, b, c, d] = [
        arr.first()?.as_f64()? as f32,
        arr.get(1)?.as_f64()? as f32,
        arr.get(2)?.as_f64()? as f32,
        arr.get(3)?.as_f64()? as f32,
    ];
    (a.is_finite() && b.is_finite() && c.is_finite() && d.is_finite()).then_some([a, b, c, d])
}

fn parse_place(value: &Value) -> Option<FieldPlace> {
    let side = match value.get("side")?.as_str()? {
        "right" => FieldSide::Right,
        "left" => FieldSide::Left,
        "below" => FieldSide::Below,
        "above" => FieldSide::Above,
        "at" => FieldSide::At,
        _ => return None,
    };
    let dx = value.get("dx")?.as_f64()? as f32;
    let dy = value.get("dy")?.as_f64()? as f32;
    (dx.is_finite() && dy.is_finite()).then_some(FieldPlace::new(side, dx, dy))
}

fn parse_about(value: &Value) -> Option<PageElement> {
    Some(PageElement {
        path: value.get("path")?.as_str()?.to_owned(),
        tag: value.get("tag")?.as_str()?.to_owned(),
        nth: usize::try_from(value.get("nth")?.as_u64()?).ok()?,
        count: usize::try_from(value.get("count")?.as_u64()?).ok()?,
        text: value.get("text")?.as_str()?.to_owned(),
        kind: value.get("kind").and_then(Value::as_str).unwrap_or_default().to_owned(),
        name: value.get("name").and_then(Value::as_str).unwrap_or_default().to_owned(),
    })
}

fn parse_snap(value: &Value) -> Option<ElementSnap> {
    let obj = value.as_object()?;
    let markup = obj.get("markup")?.as_str()?.to_owned();
    let style = obj.get("style")?.as_str()?.to_owned();
    let size_arr = obj.get("size")?.as_array()?;
    let w = size_arr.first()?.as_f64()?.round() as i32;
    let h = size_arr.get(1)?.as_f64()?.round() as i32;
    let vw = obj.get("vw")?.as_f64()?.round() as i32;
    Some(ElementSnap {
        markup,
        style,
        size: [w, h],
        vw,
    })
}

fn parse_snapshot(value: &Value) -> Option<MarkSnapshot> {
    let number = value.get("number")?.as_u64()?;
    let about = parse_about(value.get("about")?)?;
    let rect = parse_f32_4(value.get("rect")?)?;
    let place = value
        .get("place")
        .and_then(parse_place)
        .unwrap_or_else(|| FieldPlace::new(FieldSide::Below, 0.0, rect[3] + 16.0));
    let can_widen = value.get("canWiden").and_then(Value::as_bool).unwrap_or(false);
    let can_narrow = value.get("canNarrow").and_then(Value::as_bool).unwrap_or(false);
    let shift = value.get("shift").and_then(parse_f32_2).unwrap_or([0.0, 0.0]);
    let view = value.get("view").and_then(parse_f32_2);
    let snap = value.get("snap").and_then(parse_snap);
    Some(MarkSnapshot {
        number,
        about,
        rect,
        place,
        can_widen,
        can_narrow,
        shift,
        view,
        snap,
    })
}

pub(super) fn parse_said(words: &str) -> Option<Said> {
    let value: Value = serde_json::from_str(words).ok()?;
    match value.get("t")?.as_str()? {
        "over" => {
            let rect = match value.get("rect") {
                Some(Value::Null) | None => None,
                Some(rect) => parse_f32_4(rect),
            };
            let name = match value.get("name").and_then(Value::as_str) {
                Some(name) if !name.is_empty() => name.to_owned(),
                _ => match value.get("tag").and_then(Value::as_str) {
                    Some(tag) => {
                        let text = value.get("text").and_then(Value::as_str).unwrap_or_default();
                        short_name(kind_for_tag(tag), text)
                    }
                    None => String::new(),
                },
            };
            Some(Said::Over {
                target: rect.map(|rect| HoverTarget { rect, name }),
            })
        }
        "kept" => Some(Said::Kept(parse_snapshot(&value)?)),
        "changed" => Some(Said::Changed(parse_snapshot(&value)?)),
        "missed" => Some(Said::Missed {
            number: value.get("number")?.as_u64()?,
        }),
        "places" => {
            let marks = value
                .get("marks")?
                .as_array()?
                .iter()
                .filter_map(|item| {
                    let number = item.get("number")?.as_u64()?;
                    let rect = match item.get("rect") {
                        Some(Value::Null) | None => None,
                        Some(rect) => parse_f32_4(rect),
                    };
                    let can_widen = item.get("canWiden").and_then(Value::as_bool).unwrap_or(false);
                    let snap = item.get("snap").and_then(parse_snap);
                    Some(Placed {
                        number,
                        rect,
                        can_widen,
                        snap,
                    })
                })
                .collect();
            Some(Said::Places {
                at: parse_f32_2(value.get("at")?)?,
                view: parse_f32_2(value.get("view")?)?,
                marks,
            })
        }
        "peek" => {
            let rect = match value.get("rect") {
                Some(Value::Null) | None => None,
                Some(rect) => parse_f32_4(rect),
            };
            Some(Said::Peek { rect })
        }
        "link" => Some(Said::Link {
            href: value.get("href")?.as_str()?.to_owned(),
        }),
        "meta" => {
            let url = value.get("url")?.as_str()?.to_owned();
            let title = value
                .get("title")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|t| !t.is_empty())
                .map(str::to_owned);
            Some(Said::Meta { url, title })
        }
        _ => None,
    }
}

pub(super) fn shape_kind(shape: &MarkShape) -> PageShape {
    match shape {
        MarkShape::Point => PageShape::Point,
        MarkShape::Box { .. } => PageShape::Box,
        MarkShape::Arrow { .. } => PageShape::Arrow,
        MarkShape::Pen { .. } => PageShape::Pen,
    }
}

pub(super) fn keep_shape_args(shape: &MarkShape) -> Option<(&'static str, [f32; 4], [f32; 2])> {
    match shape {
        MarkShape::Point => None,
        MarkShape::Box { .. } => {
            let r = shape.bounds()?;
            Some(("box", r, [r[0] + 28.0_f32.min(r[2] / 2.0), r[1] + r[3]]))
        }
        MarkShape::Arrow { to, .. } => Some(("arrow", shape.bounds()?, *to)),
        MarkShape::Pen { samples } => {
            let end = samples.last()?.at;
            Some(("pen", shape.bounds()?, end))
        }
    }
}

pub(super) fn keep_shape_script(mark_id: u64, shape: &MarkShape) -> Option<String> {
    let (kind, [x, y, w, h], [px, py]) = keep_shape_args(shape)?;
    Some(format!(
        "vibest.keepDrawn({mark_id}, \"{kind}\", [{x}, {y}, {w}, {h}], [{px}, {py}])"
    ))
}
