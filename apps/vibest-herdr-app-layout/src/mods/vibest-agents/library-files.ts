import { libraryRoots } from "@vibest/state/file-meta"
import {
  folderKey,
  libraryEntries,
  type LibraryEntry,
  libraryRows,
  type LibrarySort,
  recentFiles,
} from "@vibest/state/library"
import { LOADING } from "@vibest/state/panel-data"
import type { exec } from "herdr"

const LIST_FILES = `[ -e "$1" ] || exit 0
cd "$1" || exit 1
depth=$2
shift 2
for path do
  [ -e "$path" ] || continue
  if [ "$(uname)" = Darwin ]; then
    find "$path" $depth -type d -exec stat -f 'd %z %m %N' {} + -o -type f -exec stat -f 'f %z %m %N' {} +
  else
    find "$path" $depth -type d -exec stat -c 'd %s %Y %n' {} + -o -type f -exec stat -c 'f %s %Y %n' {} +
  fi
done`

const FILES_FIRST_THEN_NEWEST = "LC_ALL=C sort -s -k1,1r -k3,3nr"
const NEWEST_FILES = `( ${LIST_FILES} ) | ${FILES_FIRST_THEN_NEWEST} | head -n 5`

const ANY_DEPTH = ""
const ITSELF = "-maxdepth 0"
const DIRECTLY_IN_IT = "-mindepth 1 -maxdepth 1"

const TOP = ""

export interface Location {
  readonly directory: string
  readonly on: string | null
}

export class LibraryFiles {
  recent: readonly LibraryEntry[] = []
  rows: readonly LibraryEntry[] = []
  message = LOADING
  selected = 0
  private readonly folders = new Map<string, readonly LibraryEntry[]>()
  private open: ReadonlySet<string> = new Set()
  private openPaths = ""

  constructor(
    private readonly run: typeof exec,
    readonly where: Location,
    private sort: LibrarySort,
  ) {}

  follow(flipped: ReadonlySet<string>): (() => Promise<void>) | null {
    const prefix = folderKey(TOP)
    const paths = [TOP, ...[...flipped].flatMap((key) => (key.startsWith(prefix) ? [key.slice(prefix.length)] : []))]
    const openPaths = JSON.stringify(paths)

    if (openPaths === this.openPaths) return null
    this.openPaths = openPaths
    this.open = flipped

    return () => this.readFolders(paths.filter((path) => !this.folders.has(path)))
  }

  async readRecent(): Promise<void> {
    this.recent = recentFiles(await this.read(NEWEST_FILES, ANY_DEPTH, libraryRoots))
  }

  select(index: number): void {
    this.selected = Math.max(0, Math.min(index, this.rows.length - 1))
  }

  sortBy(sort: LibrarySort): void {
    this.sort = sort
    this.arrange()
  }

  private async readFolders(paths: readonly string[]): Promise<void> {
    await Promise.all(
      paths.map(async (path) => {
        this.folders.set(
          path,
          path === TOP
            ? await this.read(LIST_FILES, ITSELF, libraryRoots)
            : await this.read(LIST_FILES, DIRECTLY_IN_IT, [path]),
        )
      }),
    )
    this.arrange()
  }

  private arrange(): void {
    const path = this.rows[this.selected]?.path
    this.rows = libraryRows([...this.folders.values()].flat(), this.open, this.sort)
    this.select(this.rows.findIndex((entry) => entry.path === path))
    this.message = this.rows.length === 0 ? "No project files yet." : ""
  }

  private async read(script: string, depth: string, paths: readonly string[]): Promise<LibraryEntry[]> {
    const { directory, on } = this.where
    const r = await this.run("sh", ["-c", script, "library", directory, depth, ...paths], { on })

    if (r.code !== 0) throw new Error(r.stderr)

    return libraryEntries(r.stdout)
  }
}
