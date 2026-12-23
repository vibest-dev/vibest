import type { exec } from "herdr"

import type { PanelFile } from "../../shared/panel-file.ts"

const PREVIEW_DIR = "cache/vibest-file-preview"

const COPY_LOCAL =
  'src=$1; dst=$2; [ -f "$src" ] || exit 1; mkdir -p "${dst%/*}"; cmp -s "$src" "$dst" || cp "$src" "$dst"'

const COPY_REMOTE =
  'src=$1; dst=$2; tmp=$dst.$$; mkdir -p "${dst%/*}"; hc exec --on "$3" cat "$src" > "$tmp" || { rm -f "$tmp"; exit 1; }; [ "$(wc -c < "$tmp")" -lt "$4" ] || { rm -f "$tmp"; exit 2; }; mv "$tmp" "$dst"'

const REMOTE_TIMEOUT_MS = 60_000
const HC_EXEC_BYTES = 8 * 1024 * 1024

const FAILURES = new Map([
  [0, ""],
  [2, "This image is too large to preview from another machine (8 MB or more)"],
])

const safeName = (text: string): string => text.replaceAll(/[^A-Za-z0-9]+/g, "_")

export const previewCachePath = ({ path, on }: PanelFile): string => {
  const ext = (path.split(".").pop() ?? "img").toLowerCase().replace(/[^a-z0-9]/g, "")
  const folder = on === null ? PREVIEW_DIR : `${PREVIEW_DIR}/on-${safeName(on)}`

  return `${folder}/${safeName(path).slice(-80)}.${ext || "img"}`
}

export const copyPreview = async (run: typeof exec, { path, on }: PanelFile, dest: string): Promise<string> => {
  const copied =
    on === null
      ? await run("sh", ["-c", COPY_LOCAL, "preview", path, dest])
      : await run("sh", ["-c", COPY_REMOTE, "preview", path, dest, on, String(HC_EXEC_BYTES)], {
          timeout: REMOTE_TIMEOUT_MS,
        })

  return FAILURES.get(copied.code) ?? "Unable to load image preview"
}
