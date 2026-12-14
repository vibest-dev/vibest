import { dlopen, FFIType } from "bun:ffi"
import fs from "node:fs"

import { type Liveness, livenessOf, type Processes, validPid } from "@vibest/core/runtime/processes"

const darwinLibc =
  process.platform === "darwin"
    ? dlopen("libc.dylib", {
        sysctl: {
          args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u64],
          returns: FFIType.i32,
        },
      }).symbols
    : undefined

const CTL_KERN = 1
const KERN_PROC = 14
const KERN_PROC_PID = 1
const KINFO_PROC_BYTES = 648
const KINFO_PROC_P_STAT_AT = 36
const SZOMB = 5

const darwinZombie = (sysctl: NonNullable<typeof darwinLibc>["sysctl"], pid: number) => {
  const info = new Uint8Array(KINFO_PROC_BYTES)
  const size = new BigUint64Array([BigInt(KINFO_PROC_BYTES)])
  const query = new Int32Array([CTL_KERN, KERN_PROC, KERN_PROC_PID, pid])

  return (
    sysctl(query, query.length, info, size, null, 0) === 0 &&
    size[0] === BigInt(KINFO_PROC_BYTES) &&
    info[KINFO_PROC_P_STAT_AT] === SZOMB
  )
}

const STAT_NUM_THREADS_AT = 17

const linuxZombie = (pid: number) => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8")
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ")

    return fields[0] === "Z" && fields[STAT_NUM_THREADS_AT] === "1"
  } catch {
    return false
  }
}

const isZombie = (pid: number) => (darwinLibc ? darwinZombie(darwinLibc.sysctl, pid) : linuxZombie(pid))

export const liveness = (pid: number): Liveness => {
  const seen = livenessOf(() => process.kill(pid, 0))

  return seen === "alive" && isZombie(pid) ? "exited" : seen
}

const terminate = (pid: number) => {
  if (!validPid(pid)) return
  process.kill(pid, "SIGTERM")
}

export const processes: Processes.ProcessPlatform["Service"] = {
  liveness,
  terminate,
  signalGroup: (pid, signal) => process.kill(-pid, signal),
  pid: process.pid,
  uid: process.getuid?.(),
}
