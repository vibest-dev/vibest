---
name: attention
description: Ask the person for a decision, a review or help with a blocker through the attention queue, and write the ui they answer with. Read it before you run vibest attention open.
---

# Attention

Attention is the one channel from you to the person. Open an item when you need their decision, review or help, or when
they must know something; then end your execution. Their answer arrives as a message from the user.

```sh
vibest attention open '<summary>' [--issue <n>] [--ui <file|->]
vibest attention resolve <id>      # withdraw your own item once you no longer need it
```

- Every open is its own item. To replace an item, resolve the old one (`vibest attention resolve <id>`) and open a new one.
- When the user dismisses an item of yours or its issue closes, vibest tells you with a notice naming the item; when you withdraw it yourself, nothing is said.
- The summary stands alone. Terminals, `vibest attention ls` and every client that cannot draw the ui show only the
  summary, so it says what you need and what the choices are.
- The person can always answer in their own words, whatever the ui offers; read the message you get, not only the exits
  you wrote.
- The person answers with `vibest attention resolve <id> '<message>'` or from a client; you get that message.

## The ui

The ui is optional. Write it as A2UI Express in a file and pass it with `--ui <file>` (or `--ui -` for stdin). vibest
compiles it when you open the item; when it does not fit, nothing is recorded and you get the compiler's error. Fix the
file and open again.

Every way out of the ui is `Event("reply", userMessage=...)`. The userMessage is the text sent to you as the person's
answer: write it as the instruction you want to receive, and put what they chose or typed into it with
`formatString("... ${/path} ...")`.

### Syntax

- One statement a line. `root = Component(...)` is the ui; `name = Component(...)` names a part to use by name.
- Arguments are positional in the order below, or `name=value`. `?` marks an optional one.
- Strings use `"` with `\n`; lists `[a, b]`; maps `{label: "A", value: "a"}`; `true`, `false`, numbers.
- State: `$/path = value` sets a starting value, and `$/path` as an argument binds a control to it.
- Text is Markdown. There are no operators: join text with `formatString`.
- `checks=[?required($/path, "why not yet")]` on a Button disables it, showing the message, until the value is filled.
- ChoicePicker binds a list of the chosen values; its options are `{label, value}` maps.
- Enum values are quoted strings: `variant="longText"`.

### Components

```
Button(child, variant?: "default" | "primary" | "borderless", action, weight?, checks?)
Card(child, weight?)
CheckBox(label, value, weight?, checks?)
ChoicePicker(label?, variant?: "multipleSelection" | "mutuallyExclusive", options, value, displayStyle?: "checkbox" | "chips", filterable?, weight?, checks?)
Column(children, justify?: "start" | "center" | "end" | "spaceBetween" | "spaceAround" | "spaceEvenly" | "stretch", align?: "center" | "end" | "start" | "stretch", weight?)
Divider(axis?: "horizontal" | "vertical", weight?)
Row(children, justify?: "center" | "end" | "spaceAround" | "spaceBetween" | "spaceEvenly" | "start" | "stretch", align?: "start" | "center" | "end" | "stretch", weight?)
Text(text, variant?: "caption" | "body", weight?)
TextField(label, value, placeholder?, variant?: "longText" | "number" | "shortText" | "obscured", weight?, checks?)
```

### Functions

```
and(values)
formatString(value)
not(value)
or(values)
required(value)
```

### Example

```
$/plan = ["b"]
$/keepOld = true
$/note = ""
root = Column([
  Text("The `orders` table has **3 foreign keys** pointing at it; changing the column type in place locks it for about 40 seconds.\n\n- **Size**: 42 million rows, 18 GB\n- **Peak writes**: about 320 a second\n- **Affected**: checkout, billing, reports"),
  ChoicePicker(options=[{label: "A in place: 2 minutes, a 40 second lock, orders fail at peak", value: "a"}, {label: "B shadow table: 10 minutes more, no lock, writes go to both for a while", value: "b"}], value=$/plan),
  CheckBox("Keep the old table for a week", $/keepOld),
  Row([
    Button(Text("Do the chosen plan"), "primary", action=Event("reply", userMessage=formatString("Migrate the orders table with plan ${/plan}; keep_old_table=${/keepOld}. Record the time it took on the issue."))),
    Button(Text("Hold off"), action=Event("reply", userMessage="Do not migrate yet and change no table. Wait for my next message."))
  ]),
  Divider(),
  TextField("Neither? Say what to do", $/note, placeholder="For example: wait for the weekend"),
  Button(Text("Do it my way"), action=Event("reply", userMessage=formatString("Use neither plan. Do this instead: ${/note}")), checks=[?required($/note, "Write what to do first")])
])
```
