//! project-mark.ts: the monogram and colour drawn for a project.

use unicode_normalization::UnicodeNormalization;

pub const COLORS: [&str; 6] = ["#22a99a", "#e3814f", "#5b8def", "#8b7cf6", "#3fae6a", "#d9649a"];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectMark {
    pub text: String,
    pub color: &'static str,
    /// The colour at 14% alpha.
    pub fill: String,
}

fn one_glyph(c: char) -> bool {
    matches!(c as u32,
        0x2E80..=0x2FDF | 0x3005..=0x3007 | 0x3021..=0x3029 | 0x3038..=0x303B | 0x3400..=0x4DBF | 0x4E00..=0x9FFF
        | 0xF900..=0xFAFF | 0x20000..=0x323AF
        | 0x3040..=0x30FF | 0x31F0..=0x31FF | 0xFF66..=0xFF9F
        | 0x1100..=0x11FF | 0x3130..=0x318F | 0xA960..=0xA97F | 0xAC00..=0xD7FF | 0xFFA0..=0xFFDC)
}

fn monogram(name: &str) -> String {
    let normal: String = name.nfkc().collect();
    let words: Vec<Vec<char>> = normal
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| w.chars().collect())
        .collect();
    let Some(first) = words.first().and_then(|w| w.first()).copied() else {
        return "PR".into();
    };
    if one_glyph(first) {
        return first.into();
    }
    let second = if words.len() > 1 {
        words.last().and_then(|w| w.first())
    } else {
        words[0].last()
    };
    format!("{first}{}", second.copied().unwrap_or(first)).to_uppercase()
}

pub fn project_mark(name: &str) -> ProjectMark {
    let seed = name.nfkc().collect::<String>().trim().to_lowercase();
    let index = seed.chars().fold(0usize, |n, c| (n * 31 + c as usize) % COLORS.len());
    let color = COLORS[index];
    ProjectMark {
        text: monogram(name),
        color,
        fill: format!("{color}24"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monograms() {
        assert_eq!(project_mark("vibest").text, "VT");
        assert_eq!(project_mark("herdr-app").text, "HA");
        assert_eq!(project_mark("项目").text, "项");
        assert_eq!(project_mark("--").text, "PR");
        assert_eq!(project_mark("ｖｉｂｅｓｔ"), project_mark("vibest"));
    }
}
