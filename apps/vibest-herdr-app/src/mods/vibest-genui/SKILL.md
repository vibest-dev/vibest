---
name: "genui"
description: "Write the card a person sees when you need their decision, as A2UI Express: what they should know, the controls to answer with, and the exact reply each answer sends back to you. Read before writing such a card."
---

# Cards for a person's decision

Write the card as A2UI Express in a file. vibest compiles it and returns the compiler's error when it does not fit.

Every way out of the card is `Event("reply", userMessage=...)`. The userMessage is the text sent back to you as the
person's reply: write it as the instruction you want to receive, and put what they chose or typed into it with
`formatString("... ${/path} ...")`.

## Syntax

- One statement a line. `root = Component(...)` is the card; `name = Component(...)` names a part to use by name.
- Arguments are positional in the order below, or `name=value`. `?` marks an optional one.
- Strings use `"` with `\n`; lists `[a, b]`; maps `{label: "A", value: "a"}`; `true`, `false`, numbers.
- State: `$/path = value` sets a starting value, and `$/path` as an argument binds a control to it.
- Text is Markdown. No operators: join text with `formatString`.
- `checks=[?required($/path, "why not yet")]` on a Button disables it, showing the message, until the value is filled.
- ChoicePicker binds a list of the chosen values; its options are `{label, value}` maps.

## Components

Button(child, variant?: "default" | "primary" | "borderless", action, weight?, checks?)
Card(child, weight?)
CheckBox(label, value, weight?, checks?)
ChoicePicker(label?, variant?: "multipleSelection" | "mutuallyExclusive", options, value, displayStyle?: "checkbox" | "chips", filterable?, weight?, checks?)
Column(children, justify?: "start" | "center" | "end" | "spaceBetween" | "spaceAround" | "spaceEvenly" | "stretch", align?: "center" | "end" | "start" | "stretch", weight?)
Divider(axis?: "horizontal" | "vertical", weight?)
Image(url, description?, fit?: "contain" | "cover" | "fill" | "none" | "scaleDown", variant?: "icon" | "avatar" | "smallFeature" | "mediumFeature" | "largeFeature" | "header", weight?)
Row(children, justify?: "center" | "end" | "spaceAround" | "spaceBetween" | "spaceEvenly" | "start" | "stretch", align?: "start" | "center" | "end" | "stretch", weight?)
Text(text, variant?: "caption" | "body", weight?)
TextField(label, value, placeholder?, variant?: "longText" | "number" | "shortText" | "obscured", weight?, checks?)

## Functions

and(values)
formatString(value)
not(value)
or(values)
required(value)

## Example

```
$/plan = ["B"]
$/keepOld = true
$/note = ""
root = Column([
  Text("`orders` 旧表有 **3 处外键依赖**，直接改列类型会锁表约 40 秒。需要你定迁移方式。\n\n- **表大小**：4,200 万行 / 18 GB\n- **高峰写入**：约 320 次/秒\n- **受影响服务**：checkout, billing, reports"),
  ChoicePicker(options=[{label: "A 原地改：2 分钟完成，锁表约 40 秒，高峰期会有下单失败。", value: "A"}, {label: "B 影子表：多花 10 分钟，不锁表，需要双写一段时间。", value: "B"}], value=$/plan),
  CheckBox("迁移后保留旧表一周", $/keepOld),
  Row([
    Button(Text("按所选方案做"), "primary", action=Event("reply", userMessage=formatString("用方案 ${/plan} 迁移 orders 表；keep_old_table=${/keepOld}。完成后在 I-35 里记录耗时。"))),
    Button(Text("先别动"), action=Event("reply", userMessage="暂停迁移，不要改任何表。等我进一步通知。"))
  ]),
  Divider(),
  TextField("两个都不要？说说你的想法", $/note, placeholder="比如：等周末低峰再做"),
  Button(Text("按我说的做"), action=Event("reply", userMessage=formatString("两个方案都不采用。按这个来：${/note}")), checks=[?required($/note, "先写下你的想法")])
])
```
