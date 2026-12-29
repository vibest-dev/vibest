import { BACKUP_MESSAGES, SPEC_MESSAGES } from "./demo-ask-messages.ts"

export const SPEC_ASK = {
  source: `<a2ui>
$/note = ""
root = Column([
  Text("The spec is in \`artifacts/web-ui.md\`. It adds **one page** and changes no stored data.\\n\\n- It shows what each agent does, live\\n- It adds no setting"),
  TextField("What should change?", $/note, variant="longText"),
  Row([
    Button(Text("Approve"), "primary", action=Event("reply", userMessage="Approved: implement the spec.")),
    Button(Text("Ask for changes"), action=Event("reply", userMessage=formatString("Not yet. Change this first: \${/note}")), checks=[?required($/note, "Write what should change")])
  ])
])
</a2ui>`,
  messages: SPEC_MESSAGES,
}

export const BACKUP_ASK = {
  source: `<a2ui>
$/place = ["region"]
$/days = ["30"]
$/alert = true
$/note = ""
root = Column([
  Text("The database is **18 GB** and grows by about 1 GB a month. Both places are encrypted; they differ in price and distance."),
  ChoicePicker("Place", options=[{label: "A second region: 14 € a month, survives an outage of the first", value: "region"}, {label: "The same region: 6 € a month, faster to bring back", value: "same"}], value=$/place),
  ChoicePicker("Keep each backup for", options=[{label: "7 days", value: "7"}, {label: "30 days", value: "30"}, {label: "90 days", value: "90"}], value=$/days, displayStyle="chips"),
  CheckBox("Tell me when a backup fails", $/alert),
  Divider(),
  TextField("Your own words", $/note, variant="longText", placeholder="For example: never during the day"),
  Row([
    Button(Text("Set it up"), "primary", action=Event("reply", userMessage=formatString("Set it up: place=\${/place}, keep \${/days} days, alert=\${/alert}. \${/note}")), checks=[?required($/place, "Choose a place")]),
    Button(Text("Answer my question first"), action=Event("reply", userMessage=formatString("Change nothing yet and answer this first: \${/note}")), checks=[?required($/note, "Write your question")])
  ]),
  Text("Covers a new bucket and one entry in the job table; no change to stored data.", "caption")
])
</a2ui>`,
  messages: BACKUP_MESSAGES,
}
