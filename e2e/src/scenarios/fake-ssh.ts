import fs from "node:fs/promises"
import path from "node:path"

import { commandOf, startedAt } from "../../../tools/reap.ts"
import { alive } from "../world.ts"

export const sh = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

const spaced = (text: string) => text.trim().split(/\s+/).join(" ")

export const sshChildren = async (root: string) =>
  (await fs.readFile(path.join(root, "ssh.pids"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => {
      const [pid, ...started] = line.split(" ")

      return { pid: Number(pid), started: spaced(started.join(" ")) }
    })
    .filter(({ pid, started }) => alive(pid) && spaced(startedAt(pid)) === started && commandOf(pid).includes("vibest"))
    .map(({ pid }) => pid)

export const fakeSsh = (root: string, exports: string, empty: string) =>
  [
    "#!/bin/sh",
    `[ "$1" = -G ] && { [ "$3" = gh-shop ] && echo "hostname Example.com" || echo "hostname $3"; exit 0; }`,
    `printf '%s\\n' "$*" >> ${sh(path.join(root, "ssh.log"))}`,
    `echo "$$ $(LC_ALL=C TZ=UTC ps -p $$ -o lstart=)" >> ${sh(path.join(root, "ssh.pids"))}`,
    `[ -e ${sh(path.join(root, "down"))} ] && { echo "ssh: connect to host b-host port 22: Connection refused" >&2; exit 255; }`,
    "host=",
    "while [ $# -gt 0 ]; do",
    '  case "$1" in',
    "    -O) exit 0;;",
    "    -[bcDEeFIiJLlmopQRSWw]) shift 2;;",
    "    -[bcDEeFIiJLlmopQRSWw]*) shift;;",
    '    --) shift; [ -z "$host" ] && { host=$1; shift; }; break;;',
    "    -*) shift;;",
    '    *) [ -n "$host" ] && break; host=$1; shift;;',
    "  esac",
    "done",
    'command="$*"',
    `[ -e ${sh(path.join(root, "login"))} ] && { [ "$command" = exit ] && { rm -f ${sh(path.join(root, "login"))}; exit 0; }; echo "user@$host: Permission denied (publickey,password)." >&2; exit 255; }`,
    'case "$host" in',
    `  *refused-host*) echo "ssh: connect to host refused-host port 22: Connection refused" >&2; exit 255;;`,
    `  *bare-host*) exec env -i HOME=${sh(empty)} PATH=/usr/bin:/bin sh -c "$command";;`,
    `  *self-host*) exec bash -c "$command";;`,
    `  *rc-host*) exec env ${exports} HOME=${sh(path.join(root, "rc-home"))} SHELL=/bin/bash PATH=/usr/bin:/bin bash -c "$command";;`,
    "esac",
    `exec env ${exports} bash -c "$command"`,
    "",
  ].join("\n")
