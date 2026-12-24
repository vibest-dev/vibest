//! What the Changes page decides that the TypeScript code does not have.

use vibest_state::changes::{changed_files, file_groups, files_to_commit};

#[test]
fn a_commit_takes_what_is_staged_or_everything() {
    let staged = || changed_files("A\0src/cart.rs\0", "2\t0\tsrc/cart.rs\0", &[]);
    let unstaged = || changed_files("M\0a.rs\0M\0b.rs\0", "1\t1\ta.rs\0", &[]);
    let count = |staged, unstaged| files_to_commit(&file_groups(staged, unstaged, None));
    assert_eq!(count(staged(), unstaged()), Some((1, true)));
    assert_eq!(count(vec![], unstaged()), Some((2, false)));
    assert_eq!(count(vec![], vec![]), None);
}
