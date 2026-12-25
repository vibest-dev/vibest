//! Which terminals give their right clicks to the program, as a person chose in the menu of each.

use std::collections::BTreeSet;

/// The addresses of those that do, after a choice for one of them. A terminal that is gone is forgotten.
pub fn after(
    mut chosen: BTreeSet<String>,
    address: String,
    to_program: bool,
    is_there: impl Fn(&str) -> bool,
) -> BTreeSet<String> {
    chosen.retain(|address| is_there(address));
    match to_program {
        true => chosen.insert(address),
        false => chosen.remove(&address),
    };
    chosen
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_choice_stays_with_its_terminal_until_that_is_gone() {
        let set = |addresses: &[&str]| -> BTreeSet<String> { addresses.iter().map(|a| a.to_string()).collect() };
        let there = |address: &str| address != "t9";
        let chosen = after(set(&["t9", "mini/t2"]), "t1".into(), true, there);
        assert_eq!(chosen, set(&["mini/t2", "t1"]));
        assert_eq!(after(chosen, "t1".into(), false, there), set(&["mini/t2"]));
    }
}
