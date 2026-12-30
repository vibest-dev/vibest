---
name: a2ui
description: Ask the person with a form. Read it before you pass --ui to vibest attention open.
---

# A2UI

You ask the person with a form. Write it to a file and open it: `vibest attention open '<summary>' --ui <file>`. Vibest
draws it in their app, and the button they press sends you its `userMessage`.

```
$/plan = ["b"]
$/note = ""
root = Column([
  Text("""The `orders` table needs a new column type. The steps are in [migration.sql](artifacts/migration.sql).

- **42 million** rows, about **320** writes a second"""),
  ChoicePicker(options=[
    {label: "In place: 2 minutes, orders fail for 40 seconds", value: "a"},
    {label: "Through a copy: 10 minutes, nothing fails", value: "b"}
  ], value=$/plan),
  TextField("Anything else", $/note, variant="longText"),
  Row([
    Button(Text("Not yet"), action=Event("reply", userMessage=formatString("Do not migrate yet. ${/note}"))),
    Button(Text("Migrate"), "primary", action=Event("reply", userMessage=formatString("Migrate with plan ${/plan}. ${/note}")))
  ])
])
```

- `root` is the form. `$/note = ""` is what a field starts with; `${/note}` in `formatString` puts it into the answer.
- `userMessage` is what you will read: write it as the instruction you want.
- What they should look at is a Markdown link in the text: a file, a pull request, a web page.
- `checks=[?required($/note, "Say why first")]` on a button holds it until the field is filled.

Only these parts exist, and every argument can be named:

| Part                                                      | Use                                                                                 |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `Text(text, variant?)`                                    | Markdown without HTML or pictures; `"caption"` is small print                       |
| `Button(Text(label), variant?, action, checks?)`          | `"primary"` is the main one; the action is always `Event("reply", userMessage=...)` |
| `TextField(label, value, placeholder?, variant?)`         | `"longText"` takes several lines                                                    |
| `ChoicePicker(label?, variant?, options, value)`          | `value` is a list; `"multipleSelection"` lets them pick several                     |
| `CheckBox(label, value)`                                  | `value` is true or false                                                            |
| `Column([...])`, `Row([...])`, `Card(child)`, `Divider()` | layout                                                                              |

A form that does not fit opens nothing and prints the error.
