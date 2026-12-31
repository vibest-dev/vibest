//! Command string and JSON field parsing helpers for the non-macOS live-page stand-in.

pub(super) fn json_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

pub(super) fn parse_one_f32(script: &str, prefix: &str) -> Option<f32> {
    let value: f32 = script.strip_prefix(prefix)?.strip_suffix(')')?.trim().parse().ok()?;
    value.is_finite().then_some(value)
}

pub(super) fn parse_two_f32(script: &str, prefix: &str) -> Option<[f32; 2]> {
    let args = script.strip_prefix(prefix)?.strip_suffix(')')?;
    let (a, b) = args.split_once(',')?;
    let x: f32 = a.trim().parse().ok()?;
    let y: f32 = b.trim().parse().ok()?;
    (x.is_finite() && y.is_finite()).then_some([x, y])
}

pub(super) fn parse_four_f32(script: &str, prefix: &str) -> Option<[f32; 4]> {
    let args = script.strip_prefix(prefix)?.strip_suffix(')')?;
    let parts: Vec<f32> = args
        .split(',')
        .map(|part| part.trim().parse::<f32>().ok())
        .collect::<Option<_>>()?;
    match parts.as_slice() {
        &[a, b, c, d] if a.is_finite() && b.is_finite() && c.is_finite() && d.is_finite() => Some([a, b, c, d]),
        _ => None,
    }
}

pub(super) fn parse_one_u64(script: &str, prefix: &str) -> Option<u64> {
    script.strip_prefix(prefix)?.strip_suffix(')')?.trim().parse().ok()
}

pub(super) fn parse_str_arg<'a>(script: &'a str, prefix: &str) -> Option<&'a str> {
    let raw = script.strip_prefix(prefix)?.strip_suffix(')')?.trim();
    raw.strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .or_else(|| raw.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
}

pub(super) fn parse_keep(script: &str) -> Option<(u64, f32, f32)> {
    let args = script.strip_prefix("vibest.keep(")?.strip_suffix(')')?;
    let (num, rest) = args.split_once(',')?;
    let number: u64 = num.trim().parse().ok()?;
    let coords = rest.trim().trim_start_matches('[').trim_end_matches(']');
    let (x, y) = coords.split_once(',')?;
    let x: f32 = x.trim().parse().ok()?;
    let y: f32 = y.trim().parse().ok()?;
    (x.is_finite() && y.is_finite()).then_some((number, x, y))
}

pub(super) fn parse_keep_drawn(script: &str) -> Option<(u64, &str, [f32; 4], [f32; 2])> {
    let args = script.strip_prefix("vibest.keepDrawn(")?.strip_suffix(')')?;
    let (num, rest) = args.split_once(',')?;
    let number: u64 = num.trim().parse().ok()?;
    let (shape_raw, rest) = rest.split_once(',')?;
    let shape = shape_raw.trim().strip_prefix('"')?.strip_suffix('"')?;
    let rect_open = rest.find('[')?;
    let rect_close = rest[rect_open..].find(']')? + rect_open;
    let rect_parts: Vec<f32> = rest[rect_open + 1..rect_close]
        .split(',')
        .map(|part| part.trim().parse::<f32>().ok())
        .collect::<Option<_>>()?;
    let &[rx, ry, rw, rh] = rect_parts.as_slice() else {
        return None;
    };
    let tail = &rest[rect_close + 1..];
    let pt_open = tail.find('[')?;
    let pt_close = tail[pt_open..].find(']')? + pt_open;
    let (px, py) = tail[pt_open + 1..pt_close].split_once(',')?;
    let px: f32 = px.trim().parse().ok()?;
    let py: f32 = py.trim().parse().ok()?;
    [rx, ry, rw, rh, px, py]
        .iter()
        .all(|v| v.is_finite())
        .then_some((number, shape, [rx, ry, rw, rh], [px, py]))
}

pub(super) fn parse_reveal(script: &str) -> Option<(u64, Option<[f32; 4]>)> {
    let args = script.strip_prefix("vibest.reveal(")?.strip_suffix(')')?.trim();
    match args.split_once(',') {
        None => Some((args.parse().ok()?, None)),
        Some((num, rest)) => {
            let number: u64 = num.trim().parse().ok()?;
            let rect_open = rest.find('[')?;
            let rect_close = rest[rect_open..].find(']')? + rect_open;
            let parts: Vec<f32> = rest[rect_open + 1..rect_close]
                .split(',')
                .map(|part| part.trim().parse::<f32>().ok())
                .collect::<Option<_>>()?;
            match parts.as_slice() {
                &[x, y, w, h] if [x, y, w, h].iter().all(|v| v.is_finite()) => Some((number, Some([x, y, w, h]))),
                _ => None,
            }
        }
    }
}

pub(super) fn parse_find(script: &str) -> Option<Vec<(u64, String)>> {
    let body = script
        .strip_prefix("vibest.find(")?
        .strip_suffix(')')?
        .trim()
        .strip_prefix('[')?
        .strip_suffix(']')?;
    let mut out = Vec::new();
    let mut rest = body;
    while let Some(open) = rest.find('{') {
        rest = &rest[open + 1..];
        let Some(close) = rest.find('}') else { break };
        let entry = &rest[..close];
        rest = &rest[close + 1..];
        let number = json_u64_field(entry, "number")?;
        let path = json_str_field(entry, "path")?;
        out.push((number, path));
    }
    Some(out)
}

fn json_u64_field(obj: &str, key: &str) -> Option<u64> {
    let needle = format!(r#""{key}":"#);
    let after = obj.split_once(&needle)?.1.trim_start();
    let end = after.find(|c: char| !c.is_ascii_digit()).unwrap_or(after.len());
    after[..end].parse().ok()
}

fn json_str_field(obj: &str, key: &str) -> Option<String> {
    let needle = format!(r#""{key}":""#);
    let after = obj.split_once(&needle)?.1;
    let mut out = String::new();
    let mut chars = after.chars();
    while let Some(ch) = chars.next() {
        match ch {
            '"' => return Some(out),
            '\\' => match chars.next()? {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                'n' => out.push('\n'),
                other => out.push(other),
            },
            ch => out.push(ch),
        }
    }
    None
}
