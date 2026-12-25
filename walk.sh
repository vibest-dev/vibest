set -euo pipefail
export D="$RUNNER_TEMP/files" CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_BUILD_JOBS=4
export VIBEST_HOME="$D/home" HC_SOCKET="$D/hc.sock" PATH="$HOME/files-cli/debug:$PATH"
mkdir -p "$D" walk-out
export OUT="$PWD/walk-out"
cd packages/desktop
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
rustup toolchain install 1.100.1 --profile minimal --component clippy,rustfmt
bash scripts/rune.sh
cargo fmt --all --check
cargo build --locked -p vibest-desktop
cargo build --locked --manifest-path "$HOME"/.cargo/git/checkouts/rune-*/591bc51/Cargo.toml --target-dir "$HOME/files-cli" -p rune-cli
python3 ../../walk.py
cat >> crates/client/tests/window.rs <<'EOF'

#[tokio::test]
async fn walk_real_content_search() {
    use vibest_client::content_search::Search;
    let store = store().await;
    for (name, query, count, more) in [("repo", "deck", 3, false), ("repo", "filler", 100, true), ("repo", "not-here", 0, false), ("plain", "deck", 1, false)] {
        let root = TreeRoot { cwd: Some(format!("{}/{name}", std::env::var("D").unwrap())), ..TreeRoot::default() };
        let mut search = Search::start(&store, &root, query);
        let now = std::time::Instant::now();
        while !search.has_news() && now.elapsed().as_secs() < 10 { tokio::time::sleep(std::time::Duration::from_millis(5)).await; }
        search.poll();
        let Search::Done(Ok(result)) = search else { panic!("search failed") };
        println!("{} {}: {:?} after {:?}", name, query, &result.hits[..result.hits.len().min(3)], now.elapsed());
        assert_eq!((result.hits.len(), result.more), (count, more));
    }
}
EOF
cargo test --locked -p vibest-client --test window walk_real_content_search -- --nocapture
