# Output

1. A value too large to return inline goes through the spill (`packages/core/src/tool-output.ts`, `packages/core/src/spill.ts`): the whole of it is saved to a file and what is returned is marked and names that file. No second limit stands in front of it, and nothing that must stay whole (logs, errors, messages between sessions) is cut.
2. Every other cut of text or of a list goes through `Text.cut`, `Text.firstLine` or `Text.cap` from `@vibest/schema/text`: it never splits a character, and the reader always sees that something was left out (a mark, a count or a note). Only a display label (a pane name, a default session name), a search hit line and the spill's own preview pass an empty mark.
