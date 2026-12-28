//! Something of a conversation that is read again whenever it may be another, one read at a time.

/// Two reads at once could end in the other order, and the older answer would take the place of the newer one.
#[derive(Debug, Default)]
pub struct Fresh {
    is_old: bool,
    is_under_way: bool,
}

impl Fresh {
    /// What was read may be another now.
    pub fn changed(&mut self) {
        self.is_old = true;
    }

    /// What changed was told with the news of it. Only a read that is under way may not have it.
    pub fn told(&mut self) {
        self.is_old |= self.is_under_way;
    }

    /// Whether `begin` has something to do.
    pub fn is_wanted(&self) -> bool {
        self.is_old && !self.is_under_way
    }

    /// Whether to read it now.
    pub fn begin(&mut self) -> bool {
        let begins = self.is_wanted();
        if begins {
            (self.is_old, self.is_under_way) = (false, true);
        }
        begins
    }

    /// The read is over. False when something changed meanwhile: its answer is an old one, and it is to be read once more.
    pub fn end(&mut self) -> bool {
        self.is_under_way = false;
        !self.is_old
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_changes_during_a_read_is_read_once_more() {
        let mut fresh = Fresh::default();
        assert!(!fresh.begin(), "nobody asked for it");
        fresh.changed();
        assert!(fresh.begin());
        fresh.changed();
        assert!(!fresh.begin(), "one read at a time");
        fresh.changed();
        assert!(!fresh.end(), "its answer is an old one");
        assert!(fresh.begin() && fresh.end());
        assert!(!fresh.begin(), "once for both changes");
        fresh.told();
        assert!(!fresh.begin(), "it was told what changed");
        fresh.changed();
        assert!(fresh.begin());
        fresh.told();
        assert!(!fresh.end() && fresh.begin(), "the answer may be without it");
    }
}
