//! Freehand ink contour builder and hit-testing.
//!
//! Adapted from Rune Canvas (`crates/ink/src/contour.rs`, <https://github.com/Quorafind/rune-canvas>).
//!
//! MIT License
//!
//! Copyright (c) 2026 Boninall
//!
//! Permission is hereby granted, free of charge, to any person obtaining a copy
//! of this software and associated documentation files (the "Software"), to deal
//! in the Software without restriction, including without limitation the rights
//! to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
//! copies of the Software, and to permit persons to whom the Software is
//! furnished to do so, subject to the following conditions:
//!
//! The above copyright notice and this permission notice shall be included in all
//! copies or substantial portions of the Software.
//!
//! THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//! IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
//! FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
//! AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
//! LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//! OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
//! SOFTWARE.

use std::f64::consts::{PI, TAU};
use std::ops::{Add, AddAssign, Div, Mul, Sub};

use super::PenSample;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Vec2 {
    x: f64,
    y: f64,
}

impl Vec2 {
    const ZERO: Self = Self { x: 0.0, y: 0.0 };

    fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }

    fn from_f32(p: [f32; 2]) -> Self {
        Self {
            x: f64::from(p[0]),
            y: f64::from(p[1]),
        }
    }

    fn to_f32(self) -> [f32; 2] {
        [self.x as f32, self.y as f32]
    }

    fn length(self) -> f64 {
        self.x.hypot(self.y)
    }

    fn distance(self, other: Self) -> f64 {
        (self - other).length()
    }

    fn dot(self, other: Self) -> f64 {
        self.x * other.x + self.y * other.y
    }

    fn normalized(self) -> Self {
        let len = self.length();
        if len > 1e-12 { self / len } else { Self::ZERO }
    }
}

impl Add for Vec2 {
    type Output = Self;
    fn add(self, rhs: Self) -> Self {
        Self::new(self.x + rhs.x, self.y + rhs.y)
    }
}

impl AddAssign for Vec2 {
    fn add_assign(&mut self, rhs: Self) {
        self.x += rhs.x;
        self.y += rhs.y;
    }
}

impl Sub for Vec2 {
    type Output = Self;
    fn sub(self, rhs: Self) -> Self {
        Self::new(self.x - rhs.x, self.y - rhs.y)
    }
}

impl Mul<f64> for Vec2 {
    type Output = Self;
    fn mul(self, rhs: f64) -> Self {
        Self::new(self.x * rhs, self.y * rhs)
    }
}

impl Div<f64> for Vec2 {
    type Output = Self;
    fn div(self, rhs: f64) -> Self {
        Self::new(self.x / rhs, self.y / rhs)
    }
}

#[derive(Clone, Copy)]
struct Knot {
    point: Vec2,
    radius: f64,
}

fn cross(a: Vec2, b: Vec2) -> f64 {
    a.x * b.y - a.y * b.x
}

fn normal(v: Vec2) -> Vec2 {
    Vec2::new(-v.y, v.x)
}

fn direction(a: Knot, b: Knot) -> Vec2 {
    (b.point - a.point).normalized()
}

fn smooth(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Estimates pen width from pointer velocity with time-constant smoothing, independent of refresh rate.
fn knots(samples: &[PenSample], width: f64) -> Vec<Knot> {
    let mut nodes: Vec<Knot> = Vec::with_capacity(samples.len());
    let mut pressure = 0.65;
    let mut last_time = 0.0;
    for sample in samples {
        if !sample.at[0].is_finite() || !sample.at[1].is_finite() {
            continue;
        }
        let p = Vec2::from_f32(sample.at);
        let distance = nodes.last().map_or(0.0, |last| last.point.distance(p));
        let dt = if sample.time.is_finite() && sample.time > last_time && !nodes.is_empty() {
            (sample.time - last_time).clamp(0.0005, 0.1)
        } else {
            1.0 / 120.0
        };
        let speed = distance / dt;
        let input = 0.08 + 0.76 / (1.0 + speed / 620.0);
        if nodes.is_empty() {
            pressure = input;
        } else {
            let response = 0.018;
            let travel = distance / (3.0 * width).max(1.0);
            pressure += (input - pressure) * -(-dt / response - travel).exp_m1();
        }
        let weight = 0.16 + 0.94 * pressure.powf(0.78);
        let radius = width * 0.5 * weight;
        if let Some(last) = nodes.last_mut()
            && distance < 1e-5
        {
            last.radius = last.radius.max(radius);
        } else {
            nodes.push(Knot { point: p, radius });
        }
        if sample.time.is_finite() {
            last_time = sample.time;
        }
    }
    stabilize(&mut nodes, width);
    nodes
}

/// Locally and symmetrically suppresses hand jitter without lagging the pen tip; sharp turns stay crisp.
fn stabilize(nodes: &mut [Knot], width: f64) {
    if nodes.len() < 3 {
        return;
    }
    let amount = 0.50;
    let threshold = (width * 0.45).clamp(0.25, 2.5);
    let mut previous = nodes[0].point;
    for i in 1..nodes.len() - 1 {
        let p = nodes[i].point;
        let next = nodes[i + 1].point;
        let (left, right) = (p.distance(previous), p.distance(next));
        if left + right < 1e-9 {
            previous = p;
            continue;
        }
        let midpoint = previous + (next - previous) * (left / (left + right));
        let drift = midpoint - p;
        let suppression = 1.0 - smooth(drift.length() / (threshold * 2.0));
        nodes[i].point += drift * (amount * suppression);
        previous = p;
    }
}

/// Damped central tangent that shortens handles at sharp corners to avoid self-intersecting loops.
fn tangent(nodes: &[Knot], i: usize, chord: Vec2, start: bool) -> Vec2 {
    if i == 0 || i + 1 == nodes.len() {
        return chord;
    }
    let a = nodes[i].point - nodes[i - 1].point;
    let b = nodes[i + 1].point - nodes[i].point;
    let (u, v) = (a.normalized(), b.normalized());
    let adjacent = if start { a } else { b };
    let damp = smooth((u.dot(v) + 0.85) / 1.35);
    (u + v).normalized() * (damp * chord.length().min(adjacent.length() * 1.5))
}

fn spine(samples: &[PenSample], width: f64) -> Vec<Knot> {
    let nodes = knots(samples, width);
    if nodes.len() < 2 {
        return nodes;
    }
    let mut spine = Vec::with_capacity(nodes.len() * 2);
    spine.push(nodes[0]);
    for i in 0..nodes.len() - 1 {
        let (a, b) = (nodes[i], nodes[i + 1]);
        let chord = b.point - a.point;
        let first = tangent(&nodes, i, chord, true);
        let last = tangent(&nodes, i + 1, chord, false);
        let bend = (first - chord).length().max((last - chord).length());
        let split = (bend / (width * 0.035).clamp(0.04, 0.5)).sqrt().ceil() as usize;
        let split = split.clamp(1, 24);
        for j in 1..=split {
            let t = j as f64 / split as f64;
            let u = 1.0 - t;
            let point = a.point + chord * smooth(t) + (first * u - last * t) * (u * t);
            if spine.last().is_some_and(|k| k.point.distance(point) > 1e-6) {
                spine.push(Knot {
                    point,
                    radius: a.radius + (b.radius - a.radius) * smooth(t),
                });
            }
        }
    }
    if spine.len() > 1 {
        taper(&mut spine, width);
    }
    simplify(&mut spine, (width * 0.007).clamp(0.002, 0.075));
    spine
}

fn simplify(knots: &mut Vec<Knot>, tolerance: f64) {
    let Some(last) = knots.len().checked_sub(1) else {
        return;
    };
    let mut from = 0;
    let mut write = 1;
    while from < last {
        let mut stride = 1;
        while from + stride < last && stride < 64 {
            let to = (from + 2 * stride).min(last);
            let (a, b) = (knots[from], knots[to]);
            let chord = b.point - a.point;
            let distance = chord.length();
            if distance < 1e-6 {
                break;
            }
            let unit = chord / distance;
            let mut previous = 0.0;
            let valid = knots[from + 1..to].iter().all(|v| {
                let delta = v.point - a.point;
                let t = delta.dot(unit) / distance;
                let fits = t >= previous
                    && t <= 1.0
                    && cross(delta, unit).abs() <= tolerance
                    && (v.radius - a.radius - (b.radius - a.radius) * t).abs() <= tolerance;
                previous = t;
                fits
            });
            if !valid {
                break;
            }
            stride = to - from;
        }
        from += stride;
        knots[write] = knots[from];
        write += 1;
    }
    knots.truncate(write);
}

fn taper(spine: &mut Vec<Knot>, width: f64) {
    let length: f64 = spine.windows(2).map(|s| s[1].point.distance(s[0].point)).sum();
    if length < 1e-6 {
        return;
    }
    let ramp = (width * 1.8).min(length * 0.28);
    if ramp < 1e-6 {
        return;
    }
    let strength = 0.56;
    let mut distance = 0.0;
    let mut previous = spine[0].point;
    let mut out = Vec::with_capacity(spine.len() + 6);
    let stops = [0.45 * ramp, ramp, length - ramp, length - 0.45 * ramp];
    let mut next = 0;
    for (i, &node) in spine.iter().enumerate() {
        let step = node.point.distance(previous);
        let end = distance + step;
        let gain = |d: f64| 1.0 - strength * ((1.0 - smooth(d / ramp)) * 0.56 + (1.0 - smooth((length - d) / ramp)));
        while next < stops.len() && stops[next] < end {
            let d = stops[next];
            if i > 0 && d - distance > 1e-5 && end - d > 1e-5 {
                let t = (d - distance) / step;
                out.push(Knot {
                    point: previous + (node.point - previous) * t,
                    radius: (spine[i - 1].radius * (1.0 - t) + node.radius * t) * gain(d),
                });
            }
            next += 1;
        }
        out.push(Knot {
            radius: node.radius * gain(end),
            ..node
        });
        previous = node.point;
        distance = end;
    }
    *spine = out;
}

fn arc(out: &mut Vec<Vec2>, node: Knot, from: Vec2, angle: f64) {
    let mut steps = (angle.abs() * node.radius.sqrt() * 1.8).ceil().clamp(3.0, 64.0) as usize;
    if (angle.abs() - PI).abs() < 1e-9 {
        steps = steps.next_multiple_of(2);
    }
    for i in 1..steps {
        let (sin, cos) = (angle * i as f64 / steps as f64).sin_cos();
        out.push(node.point + (from * cos + normal(from) * sin) * node.radius);
    }
}

/// Emits one side of the stroke boundary and rounds the far tip by a semicircle to join the return side.
fn side(out: &mut Vec<Vec2>, spine: &[Knot]) {
    let mut unit = direction(spine[0], spine[1]);
    out.push(spine[0].point + normal(unit) * spine[0].radius);
    for window in spine.windows(3) {
        let node = window[1];
        let next = direction(node, window[2]);
        let dot = unit.dot(next).clamp(-1.0, 1.0);
        let turn = cross(unit, next);
        if dot < -0.975 || (dot < 0.72 && turn < 0.0) {
            out.push(node.point + normal(unit) * node.radius);
            arc(
                out,
                node,
                normal(unit),
                if dot < -0.975 { -PI } else { turn.atan2(dot) },
            );
            out.push(node.point + normal(next) * node.radius);
        } else {
            let miter = (normal(unit) + normal(next)) / (1.0 + dot);
            out.push(node.point + miter * (node.radius / (miter.length() / 1.35).max(1.0)));
        }
        unit = next;
    }
    let end = spine[spine.len() - 1];
    out.push(end.point + normal(unit) * end.radius);
    arc(out, end, normal(unit), -PI);
}

/// Builds a closed, smooth ink contour polygon in the same coordinate space as `samples`.
pub fn build_outline(samples: &[PenSample], width: f32) -> Vec<[f32; 2]> {
    if samples.is_empty() || !width.is_finite() || width <= 0.0 {
        return Vec::new();
    }
    let mut nodes = spine(samples, f64::from(width));
    let mut outline = Vec::new();
    match nodes.as_slice() {
        [] => {}
        [node] => {
            let n = ((node.radius.sqrt() * 3.0).ceil() as usize).clamp(5, 20) * 4;
            for i in 0..n {
                let (s, c) = (-TAU * i as f64 / n as f64).sin_cos();
                outline.push(node.point + Vec2::new(c, s) * node.radius);
            }
        }
        _ => {
            outline.reserve(nodes.len() * 2 + 20);
            side(&mut outline, &nodes);
            nodes.reverse();
            side(&mut outline, &nodes);
        }
    }
    outline.into_iter().map(Vec2::to_f32).collect()
}

/// Returns the tight axis-aligned bounding box `[x, y, width, height]` of a contour polygon.
pub fn outline_bounds(outline: &[[f32; 2]]) -> Option<[f32; 4]> {
    let &[first_x, first_y] = outline.first()?;
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (first_x, first_y, first_x, first_y);
    for &[x, y] in &outline[1..] {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }
    Some([min_x, min_y, max_x - min_x, max_y - min_y])
}

/// Whether `point` lies inside `outline` or within `tolerance` of its boundary edges.
pub fn point_hits_outline(point: [f32; 2], outline: &[[f32; 2]], tolerance: f32) -> bool {
    let Some([bx, by, bw, bh]) = outline_bounds(outline) else {
        return false;
    };
    let tol = f64::from(tolerance.max(0.0));
    let p = Vec2::from_f32(point);
    if p.x < f64::from(bx) - tol
        || p.x > f64::from(bx + bw) + tol
        || p.y < f64::from(by) - tol
        || p.y > f64::from(by + bh) + tol
    {
        return false;
    }
    let Some(&last) = outline.last() else {
        return false;
    };
    let mut from = Vec2::from_f32(last);
    let mut winding = 0i32;
    let tol_sq = tol * tol;
    for &vertex in outline {
        let to = Vec2::from_f32(vertex);
        if point_to_segment_sq(p, from, to) <= tol_sq {
            return true;
        }
        if from.y <= p.y && to.y > p.y && cross(to - from, p - from) > 0.0 {
            winding += 1;
        } else if from.y > p.y && to.y <= p.y && cross(to - from, p - from) < 0.0 {
            winding -= 1;
        }
        from = to;
    }
    winding != 0
}

fn point_to_segment_sq(p: Vec2, a: Vec2, b: Vec2) -> f64 {
    let ab = b - a;
    let len_sq = ab.dot(ab);
    if len_sq < 1e-12 {
        let d = p - a;
        return d.dot(d);
    }
    let t = ((p - a).dot(ab) / len_sq).clamp(0.0, 1.0);
    let proj = a + ab * t;
    let d = p - proj;
    d.dot(d)
}
