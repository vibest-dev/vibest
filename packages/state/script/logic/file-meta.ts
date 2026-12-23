import {
  breadcrumbMenus,
  dirtyFolderMarks,
  fileVisual,
  filterRepoFiles,
  isMutedTreeEntry,
  relativeFilePath,
  treeRoot,
  type TreeRoot,
} from "../../src/file-meta.ts"
import { fileMarks, folderEntries, foundFiles, trackedFiles } from "../../src/file-tree.ts"
import { markdownDocument } from "../../src/markdown.ts"
import type { PanelFile } from "../../src/panel-file.ts"
import { answers } from "./case.ts"

const visuals = answers("fileVisual", (i: { names: readonly string[] }) =>
  Object.fromEntries(i.names.map((name) => [name, fileVisual(name)])),
)

const muted = answers("isMutedTreeEntry", (i: { names: readonly string[] }) => i.names.filter(isMutedTreeEntry))

const root = answers("treeRoot", (i: { file: PanelFile | null; repository: TreeRoot }) =>
  treeRoot(i.file, () => i.repository),
)

const relative = answers("relativeFilePath", (i: { file: PanelFile; cwd: string | null }) =>
  relativeFilePath(i.file, i.cwd),
)

const crumbs = answers("breadcrumbMenus", (i: { file: PanelFile; cwd: string | null }) =>
  breadcrumbMenus(i.file, i.cwd),
)

const folders = answers("dirtyFolderMarks", (i: { marks: Readonly<Record<string, string>>; root: string }) =>
  dirtyFolderMarks(i.marks, i.root),
)

const find = answers("filterRepoFiles", (i: { paths: readonly string[]; query: string; limit: number }) =>
  filterRepoFiles(i.paths, i.query, i.limit),
)

const entries = answers("folderEntries", (i: { listing: string }) => folderEntries(i.listing))
const marks = answers("fileMarks", (i: { top: string; status: string }) => fileMarks(i.top, i.status))
const tracked = answers("trackedFiles", (i: { listing: string }) => trackedFiles(i.listing))
const found = answers("foundFiles", (i: { listing: string }) => foundFiles(i.listing))
const markdown = answers("markdownDocument", (i: { text: string }) => markdownDocument(i.text))

const source: PanelFile = { path: "/repo/src/app/main.ts", on: "mini" }

const document: PanelFile = {
  path: "/projects/prj_1/artifacts/docs/report.md",
  on: "mini",
  project: { directory: "/projects/prj_1", label: "vibest" },
}

const repository: TreeRoot = { key: "repo", cwd: "/repo", on: "mini" }
const paths = ["src/m/e/t/a.ts", "src/meta/index.ts", "src/shared/file-meta.ts", "src/shared/meta.ts", "README.md"]

export const fileMeta = () => [
  visuals("the badge and colour of a file follow from its name", {
    names: [
      "src/index.ts",
      "main.js",
      "script.py",
      "lib.rs",
      "server.go",
      "package.json",
      "README.md",
      "deploy.sh",
      ".zshrc",
      "Cargo.toml",
      "Dockerfile",
      ".env.local",
      "styles.scss",
      "shot.PNG",
      "LICENSE",
    ],
  }),
  muted("folders that tools fill are muted", {
    names: ["src", "node_modules", "dist", "build", "target", ".turbo", ".next", ".cache", ".DS_Store", "docs"],
  }),
  entries("a folder as the shell lists it", { listing: "d\0src\0f\0README.md\0" }),
  tracked("the files of a repository as git lists them", { listing: "README.md\0src/a.ts\0" }),
  found("the files of a folder without git as find lists them", { listing: "notes.md\nartifacts/report.md\n" }),
  marks("a new, changed, deleted or conflicting file is marked with its letter", {
    top: "/repo\n",
    status: "?? new.ts\0A  added.ts\0 M src/changed.ts\0 D gone.ts\0UU both.ts\0",
  }),
  folders("a folder shows the most urgent mark of what is in it", {
    marks: {
      "/repo/src/a/new.ts": "A",
      "/repo/src/a/mod.ts": "M",
      "/repo/src/b/del.ts": "D",
      "/repo/src/c/conflict.ts": "U",
      "/repo/docs/guide.md": "A",
      "/other/src/file.ts": "U",
    },
    root: "/repo",
  }),
  root("a document of a project is shown in the folder of the project", { file: document, repository }),
  root("another file is shown in the repository", { file: source, repository }),
  relative("a file is named from its folder", { file: source, cwd: "/repo/" }),
  relative("a file elsewhere has no such name", { file: source, cwd: "/other" }),
  crumbs("each part of the path opens the folder it is in", { file: source, cwd: "/repo" }),
  crumbs("a document starts at the name of its project", { file: document, cwd: "/repo" }),
  crumbs("a file elsewhere shows its last three parts", { file: source, cwd: "/other" }),
  find("a name that starts with the words comes first, then one that has them, then a path that has them", {
    paths,
    query: "META",
    limit: 80,
  }),
  find("without words the files are in the order of git", { paths, query: " ", limit: 2 }),
  markdown("the properties at the start are not shown, and their title names the document", {
    text: '---\ntitle: "Build notes"\n---\n# Build quirks\n\nUse Bun.\n',
  }),
  markdown("without a title the first heading names it", { text: "# Build quirks\n\nUse Bun.\n" }),
]
