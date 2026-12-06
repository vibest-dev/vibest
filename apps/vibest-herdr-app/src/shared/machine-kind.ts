export type MachineKind = "server" | "cloud" | "linux" | "desktop" | "laptop" | "mac-mini" | "mac-studio"

export const PROBE = String.raw`echo "product=$(ioreg -rd1 -n product 2>/dev/null | sed -n 's/.*"product-name" = <"\([^"]*\)">.*/\1/p')"
echo "model=$(sysctl -n hw.model 2>/dev/null)"
echo "kernel=$(cat /proc/sys/kernel/osrelease 2>/dev/null)"
echo "chassis=$(cat /sys/class/dmi/id/chassis_type 2>/dev/null)"
echo "vendor=$(cat /sys/class/dmi/id/sys_vendor 2>/dev/null)"
echo "dmi=$(cat /sys/class/dmi/id/product_name 2>/dev/null)"`

const DESKTOP = ["3", "4", "5", "6", "7", "13", "15", "16", "35"]
const LAPTOP = ["8", "9", "10", "14", "31", "32"]
const SERVER = ["17", "18", "19", "20", "21", "22", "23", "24", "28"]

const chassis = (type: string): MachineKind | null => {
  if (DESKTOP.includes(type)) return "desktop"

  if (LAPTOP.includes(type)) return "laptop"

  return SERVER.includes(type) ? "server" : null
}

const VIRTUAL = [
  "qemu",
  "kvm",
  "bochs",
  "vmware",
  "virtualbox",
  "innotek",
  "xen",
  "parallels",
  "amazon ec2",
  "google compute engine",
  "alibaba",
  "digitalocean",
  "hetzner",
  "linode",
  "vultr",
  "scaleway",
  "openstack",
  "cloud",
  "virtual machine",
]

const apple = (name: string): MachineKind | null => {
  const n = name.toLowerCase().replaceAll(/\s+/g, "")

  if (n.startsWith("macmini")) return "mac-mini"

  if (n.startsWith("macstudio")) return "mac-studio"

  if (n.startsWith("macbook")) return "laptop"

  if (n.startsWith("imac") || n.startsWith("macpro")) return "desktop"

  return null
}

export const machineKind = (probe: string): MachineKind | null => {
  const read = new Map(
    probe.split("\n").flatMap((line): [string, string][] => {
      const at = line.indexOf("=")

      return at > 0 ? [[line.slice(0, at), line.slice(at + 1).trim()]] : []
    }),
  )

  const get = (key: string): string => read.get(key) ?? ""
  const mac = apple(get("product")) ?? apple(get("model"))

  if (mac) return mac

  if (get("kernel").toLowerCase().includes("microsoft")) return "linux"

  const maker = `${get("vendor")} ${get("dmi")}`.toLowerCase()

  if (VIRTUAL.some((mark) => maker.includes(mark))) return "cloud"

  return apple(get("dmi")) ?? chassis(get("chassis"))
}
