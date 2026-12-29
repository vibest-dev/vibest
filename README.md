# Pictures of the phone app

Only for the trial of the phone app; never merged. A new file in `requests/` starts a run that takes pictures of
`apps/vibest-mobile` at the commit it names:

```json
{ "ref": "<40 letters>", "pages": ["projects"], "devices": ["iphone-small", "android-large"], "themes": ["light", "dark"], "flows": {} }
```

A page is a [Maestro](https://docs.maestro.dev) flow: `apps/vibest-mobile/shots/<page>.yaml` of that commit, else
`flows/<page>.yaml` here. `flows` in the request may bring one along (`"page.yaml": "<text>"`). No page means every page. `"text": "large"` sets larger
text in the phone first.
