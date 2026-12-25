# Switches of one build, by its environment: what asks for the frames while an agent writes. Never merged.
import re, sys

def change(path, *pairs, more=""):
    text = open(path).read()
    for old, new in pairs:
        assert text.count(old) == 1, (path, old, text.count(old))
        text = text.replace(old, new)
    open(path, "w").write(text + more)

change("features/chat/src/line.rs", (".reveal(if is_live { REVEAL } else { 0.0 })", ".reveal(if is_live && std::env::var_os(\"WALK_NO_FADE\").is_none() { REVEAL } else { 0.0 })"))
change("features/chat/src/conversation.rs", (".growth(GrowthSpec::default())", ".walk_growth()"), more="""
trait WalkGrowth {
    fn walk_growth(self) -> Self;
}
impl WalkGrowth for El {
    fn walk_growth(self) -> Self {
        match std::env::var_os("WALK_NO_GROWTH") {
            None => self.growth(GrowthSpec::default()),
            Some(_) => self.growth(GrowthSpec { spring: Spring::new(0.01, 0.0), ..GrowthSpec::default() }),
        }
    }
}
""")
change("apps/desktop/src/lib.rs", (".tab_visits_controls(true)\n", ".tab_visits_controls(true)\n        .reveal_fps(std::env::var(\"WALK_FADE_FPS\").ok().and_then(|fps| fps.parse().ok()).unwrap_or(0.0))\n"))
