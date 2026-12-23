import { changedFiles, newFileStat } from "../../src/changed-files.ts"
import { answers } from "./case.ts"

const changed = answers(
  "changedFiles",
  (i: {
    nameStatus: string
    numstat: string
    untracked: readonly { readonly path: string; readonly numstat: string }[]
  }) =>
    changedFiles(
      i.nameStatus,
      i.numstat,
      i.untracked.map(({ path, numstat }) => ({ path, stat: newFileStat(numstat) })),
    ),
)

export const changes = () => [
  changed("files of a diff and new files in one list, each with its state and its lines", {
    nameStatus: "M\0src/a.ts\0A\0src/b.ts\0D\0old.ts\0U\0src/c.ts\0",
    numstat: "3\t1\tsrc/a.ts\x005\t0\tsrc/b.ts\x000\t7\told.ts\0",
    untracked: [
      { path: "notes.md", numstat: "4\t0\tnotes.md\n" },
      { path: "logo.png", numstat: "-\t-\tlogo.png\n" },
    ],
  }),
]
