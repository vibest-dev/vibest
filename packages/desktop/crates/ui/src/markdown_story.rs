//! A sample Markdown document for visual inspection and scripted checks across light/dark themes and laptop/wide widths.

use std::sync::OnceLock;

use rune::{Cx, El, ScrollSpec, col};
use rune_kit::KitCx as _;
use vibest_kernel::App;

use crate::prose::{markdown, selectable};
use crate::style::SPACING_6;

const SAMPLE: &str = r#"# Markdown Rendering Reference — 渲染规范

Regular prose with **English bold**, *English italic*, ***bold italic***, ~~strikethrough~~, inline code `prose::markdown`, backtick address `https://vibest.sh/docs`, links to [Vibest](https://github.com/vibest-dev/vibest) and [prose.rs](packages/desktop/crates/ui/src/prose.rs), emoji ✅ ⚠️ 🚀 🧪, and footnote refs[^1] with 中文段落里的**中文加粗**、*中文斜体*、***粗斜体***与~~删除线~~[^2]。

Long address: https://github.com/vibest-dev/vibest/blob/main/packages/desktop/crates/ui/src/prose.rs?tab=readme-ov-file&ref=markdown-wide-tables-horizontal-scroll-verification-long-query-segment#L1-L120

## 2. Wide & Narrow Tables

| 模块 | 中文能力 | 渲染位置 | 状态 | 延迟 (ms) | 上下文 | 验证范围 | 负责区域 | 测试脚本 | 快捷键 | 触发条件 | 滚动方式 | 实现说明 | 关联文件 | 入口与命令 |
| --- | --- | --- | :---: | ---: | ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 文档阅读 | 中文能力强 | Files 与 Library | ✅ | 12 | 200k | Files / Library | Preview / Reading | `ui-markdown` | `Shift+Wheel` | 宽表格超出栏宽 | 触控板 / Shift+滚轮 | 宽表格在独立框内横向滚动，页面本身不移动 | `crates/ui/src/prose.rs` | `prose::markdown(app, name, words, k)` |
| 对话流 | 中文能力 | Conversation | ✅ | 18 | 200k | 流式与计划弹窗 | Virtual Rows / Modal | `chat-long` | `Trackpad` | 长代码与流式回复 | 触控板 / 滚动条拖动 | 移除对话里的重复配置，直接继承统一样式 | `features/chat/src/line.rs` | `chat::line::markdown(app, pane, key)` |
| 审阅页 | 完整支持 | Pull Requests | ⚠️ | 24 | 128k | PR 与工作流 | Description / Review | `pull-reviews` | `Scrollbar` | PR 评审与工作流 | 独立框内横向滚动 | 长路径、评审表格与工作流输出均可横向滚动 | `features/pulls/src/page.rs` | `gh pr view --json body,reviews` |
| 提醒项 | 中文能力 | Attention | 🚀 | 9 | 64k | 表单与自动化 | Attention / Automation | `attention-narrow` | `Wheel` | 表单与提醒内容 | 纵向滚轮穿透页面 | 窄列保留四个汉字宽度，避免逐字折行 | `features/hub/src/lib.rs` | `vibest attention ls --issue 803` |

| Option | Purpose | Default |
| --- | --- | ---: |
| `scroll_wide` | Horizontal scroll<br>for wide blocks | `true` |
| `table_shrink` | Minimum column width before scrolling | `Optimal` |

### 3. Lists & Tasks

- Top-level bullet with **bold** and `inline_code`
  - Nested bullet with 中文嵌套列表项
    - Third-level detail item
1. First numbered step
2. Second numbered step
   1. Nested ordered sub-step
   2. Second nested ordered sub-step
- [x] Done task item (已完成的任务)
- [~] In-progress task item (进行中的任务)
- [ ] Open task item (待处理的任务)

#### 4. Quotes & Horizontal Rule

> Outer quote explaining how wide tables stay stationary inside their frame while rows glide sideways.
>
> > Inner nested quote with *italic emphasis*, **中文重点**, and `markdown_look(k)`.
> >
> > > Third-level quote for nesting depth check.

> [!NOTE]
> GitHub alert callout rendered with its title and accent rule when alerts are enabled.

---

##### 5. Code Blocks & Diff

```rust
pub fn render_wide_markdown(app: &App, name: &str, words: &str, kit: &Kit) -> Markdown {
    let style = markdown_look(kit).text_width(measure_column_width_for_wide_tables_and_code_blocks_without_clipping(name));
    Markdown::new(words).key(name).style(style).scroll_wide(true).wrap_anywhere(true)
}
```

```typescript
export function formatTableSummary(columns: readonly string[], viewportWidth: number, scrollOffsetX: number): string {
  return `columns=${columns.join(",")} viewportWidth=${viewportWidth} scrollOffsetX=${scrollOffsetX} mode=horizontal-scroll-stationary-frame`;
}
```

```python
# 中文注释：检查列宽分配结果
def fits(widths: list[float], room: float) -> bool:
    return sum(widths) <= room
```

```bash
gh run download 1234567890 -R vibest-dev/vibest -n pictures -D /var/folders/scratchpad/pictures && ls -la /var/folders/scratchpad/pictures/ui-markdown-*.png
```

```diff
--- a/packages/desktop/crates/ui/src/prose.rs
+++ b/packages/desktop/crates/ui/src/prose.rs
@@ -70,3 +70,6 @@ pub fn markdown(app: &App, name: &str, words: &str, k: &Kit) -> Markdown {
     let drawn = Markdown::new(words)
         .key(name)
-        .style(markdown_look(k))
+        .style(style)
+        .scroll_wide(true)
+        .wrap_anywhere(true)
```

###### 6. Picture, HTML, Formula, Mermaid & Footnotes

![Wide table horizontal scroll diagram](docs/assets/markdown-table-diagram.png)

<!-- HTML comment that should never show in rendered prose -->

Inline HTML: press <kbd>Shift</kbd> + <kbd>Wheel</kbd>, replace <column> with **width**, and keep <span>raw span text</span>.

<div>
Raw HTML block paragraph for rendering review.
</div>

<details>
<summary>Collapsible details summary</summary>

Content inside a details block with `inline_code`.
</details>

Inline formula: $w_i = \max(w_{\min, i}, \alpha \cdot w_{\text{nat}, i})$ for column $i \in \{1, \dots, n\}$.

$$
\sum_{i=1}^{n} w_i \le W_{\text{page}} \implies \text{fit}, \quad \text{otherwise } W_{\text{scroll}} = \sum_{i=1}^{n} w_{\text{opt}, i}
$$

```mermaid
flowchart LR
    A[Markdown source] --> B{Wider than column?}
    B -- Yes --> C[Optimal column widths + scroll_x]
    B -- No --> D[Compact table]
```

[^1]: Footnotes verify reference linking and bottom definition spacing.
[^2]: 中文脚注示例，包含行内代码 `scroll_wide(true)` 与说明文字。
"#;

pub(crate) fn show_page(app: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let words = markdown(app, "story-markdown", SAMPLE, &k).build(&k);
    let page = col()
        .key("markdown-story-scroll")
        .w_full()
        .h_full()
        .padding(SPACING_6)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(selectable(words));
    k.scroll_bar(page)
}

/// Builds a deterministic 5,000-line Markdown document for windowed rendering and scroll benchmarks.
fn long_sample() -> &'static str {
    static DOC: OnceLock<String> = OnceLock::new();
    DOC.get_or_init(|| {
        const SECTIONS: usize = 250;
        (1..=SECTIONS)
            .map(|section| {
                let first_metric = section * 10;
                let second_metric = section * 20;
                // Exactly 20 lines per section * 250 sections = 5,000 lines.
                format!(
                    "## Section {section:03}: Windowed Markdown Document\n\
\n\
Paragraph {section} exercises **bold**, *italic*, `inline_code_{section}`, and 中文长文档分段渲染，验证五千行文档打开与滚动的性能表现。\n\
\n\
- First bullet item in section {section} with `key_{section}`\n\
- Second bullet item describing virtual block mounting and overscan\n\
  - Nested detail keeping reading width at 760 points\n\
\n\
| Column | Metric | Note |\n\
| --- | ---: | --- |\n\
| section-{section:03} | {first_metric} | Windowed table row |\n\
| block-{section:03} | {second_metric} | Scrolls without mounting offscreen blocks |\n\
\n\
```rust\n\
pub fn section_{section:03}(n: usize) -> usize {{\n\
    n.saturating_add({section})\n\
}}\n\
```\n\
> Section {section:03} summary note.\n\
\n"
                )
            })
            .collect()
    })
}

pub(crate) fn show_long_page(app: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let words = markdown(app, "story-markdown-long", long_sample(), &k).build(&k);
    let page = col()
        .key("markdown-long-scroll")
        .w_full()
        .h_full()
        .padding(SPACING_6)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(selectable(words));
    k.scroll_bar(page)
}

#[cfg(test)]
mod tests {
    use super::long_sample;

    #[test]
    fn long_sample_has_five_thousand_lines() {
        assert_eq!(long_sample().lines().count(), 5_000);
    }
}
