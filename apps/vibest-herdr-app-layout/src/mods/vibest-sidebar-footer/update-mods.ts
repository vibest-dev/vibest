import { isOutdated } from "@vibest/schema/semver"
import { Text } from "@vibest/schema/text"

import { type Keys, mergeKeys } from "./merge-keys.ts"

export interface UpdateHost {
  exec(
    command: string,
    args: string[],
    options?: { timeout?: number },
  ): Promise<{ code: number; stdout: string; stderr: string }>
  readTextFile(path: string): Promise<string | null>
  writeTextFile(path: string, text: string, expected: string | null): Promise<null>
  appHome(): string
}

export interface ModsUpdate {
  readonly step: "idle" | "running" | "done" | "failed"
  readonly error: string
}

export interface UpdateOffer {
  readonly shown: boolean
  readonly versions: string | null
}

export const updateOffer = (refused: boolean, layout: string | undefined, vibestd: string): UpdateOffer => {
  const older = isOutdated(layout, vibestd)

  return { shown: refused || older, versions: older ? `Layout ${layout}, vibest ${vibestd}` : null }
}

const failed = (error: string): ModsUpdate => ({ step: "failed", error })

export const RELEASES = "https://github.com/vibest-dev/vibest/releases/download"

const INSTALL_TIMEOUT = 300_000

export const INSTALL_SCRIPT = `base=$1 asset=$2 home=$3
tmp=$(mktemp -d) || { echo "no temporary folder" >&2; exit 1; }
fail() { echo "$1" >&2; rm -rf "$tmp"; exit 1; }
curl -fsL -o "$tmp/$asset" "$base/$asset" || fail "the download failed"
curl -fsL -o "$tmp/SHA256SUMS" "$base/SHA256SUMS" || fail "the download failed"
want=$(awk -v a="$asset" '$2 == a { print $1 }' "$tmp/SHA256SUMS")
if command -v sha256sum >/dev/null 2>&1; then got=$(sha256sum "$tmp/$asset"); else got=$(shasum -a 256 "$tmp/$asset"); fi
[ -n "$want" ] && [ "\${got%% *}" = "$want" ] || fail "the checksum does not match"
mkdir "$tmp/tree" && tar -xzf "$tmp/$asset" -C "$tmp/tree" || fail "the archive could not be unpacked"
for dir in mods layouts themes; do
  mkdir -p "$home/$dir" || fail "$home/$dir could not be written"
  for new in "$tmp/tree/$dir"/*; do
    [ -e "$new" ] || continue
    name=\${new##*/}
    rm -rf "$home/$dir/.$name.new" && cp -R "$new" "$home/$dir/.$name.new" || fail "$home/$dir could not be written"
    if [ -d "$home/$dir/$name" ]; then mv "$home/$dir/$name" "$tmp/old-$dir-$name" || fail "$home/$dir could not be written"; fi
    mv -f "$home/$dir/.$name.new" "$home/$dir/$name" || fail "$home/$dir could not be written"
  done
  for old in "$home/$dir"/vibest-* "$home/$dir"/vibest.*; do
    [ -e "$old" ] || continue
    [ -e "$tmp/tree/$dir/\${old##*/}" ] || rm -rf "$old"
  done
done
echo "$tmp"
ls "$tmp/tree/mods"`

const mergeIntoHome = async (host: UpdateHost, tree: string, mods: ReadonlySet<string>): Promise<void> => {
  const shipped = await host.readTextFile(`${tree}/keys.json`)
  const file = `${host.appHome()}/keys.json`
  const mine = await host.readTextFile(file)

  if (shipped === null) return

  const have: Keys = mine === null ? {} : JSON.parse(mine)
  const give: Keys = JSON.parse(shipped)
  const merged = mergeKeys(have, give, mods)

  if (JSON.stringify(merged.keys) !== JSON.stringify(have)) {
    await host.writeTextFile(file, `${JSON.stringify(merged.keys, null, 2)}\n`, mine)
  }
}

export const updateMods = async (host: UpdateHost, version: string, releases = RELEASES): Promise<ModsUpdate> => {
  if (version === "") return failed("vibest did not report its version")

  const asset = `vibest-herdr-app-layout-${version}.tar.gz`

  const installed = await host
    .exec("sh", ["-c", INSTALL_SCRIPT, "update-mods", `${releases}/v${version}`, asset, host.appHome()], {
      timeout: INSTALL_TIMEOUT,
    })
    .catch((): null => null)

  if (installed === null || installed.code !== 0) {
    return failed(Text.firstLine(installed?.stderr.trim() || "the update could not run"))
  }

  const [tmp = "", ...mods] = installed.stdout.trim().split("\n")

  try {
    await mergeIntoHome(host, `${tmp}/tree`, new Set(mods))
  } catch {
    return failed("keys.json could not be merged")
  } finally {
    await host.exec("rm", ["-rf", tmp]).catch((): null => null)
  }

  return { step: "done", error: "" }
}
