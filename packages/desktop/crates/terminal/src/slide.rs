//! A pane on its way to another width, beside something that slides. The program is told at once, but it takes a moment to
//! draw everything for the new width, and the pane takes one to get there: until then the last picture stays.

use std::time::{Duration, Instant};

/// A program that says nothing for so long has drawn everything.
const QUIET: Duration = Duration::from_millis(10);
/// How long the last picture stays for a program that still draws when the pane is there.
const LATE: Duration = Duration::from_millis(100);

pub(crate) struct Slide {
    is_narrower: bool,
    /// When the pane is there.
    lands: Instant,
    /// When the program last drew for the new width.
    pub(crate) drew: Option<Instant>,
}

impl Slide {
    pub(crate) fn new(is_narrower: bool, lands: Instant) -> Self {
        Self {
            is_narrower,
            lands,
            drew: None,
        }
    }

    /// When the new picture is shown. In a pane that gets narrower it would leave a gap before the pane is there.
    pub(crate) fn ends(&self) -> Instant {
        match self.drew {
            None => self.lands,
            Some(at) if self.is_narrower => (at + QUIET).clamp(self.lands, self.lands + LATE),
            Some(at) => (at + QUIET).min(self.lands + LATE),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_is_shown_when_it_is_whole_and_fills_the_pane() {
        let start = Instant::now();
        let ms = Duration::from_millis;
        let ends = |is_narrower, drew: Option<u64>| {
            let mut slide = Slide::new(is_narrower, start + ms(100));
            slide.drew = drew.map(|after| start + ms(after));
            (slide.ends() - start).as_millis()
        };
        assert_eq!(ends(false, Some(30)), 40, "it is wide enough before the pane is");
        assert_eq!(ends(true, Some(30)), 100, "it would leave a gap");
        assert_eq!(
            [ends(false, None), ends(true, None)],
            [100, 100],
            "a program that draws nothing"
        );
        assert_eq!([ends(false, Some(130)), ends(true, Some(130))], [140, 140]);
        assert_eq!(
            [ends(false, Some(900)), ends(true, Some(900))],
            [200, 200],
            "one that never stops"
        );
    }
}
