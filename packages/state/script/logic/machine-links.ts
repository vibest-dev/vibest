import { DEVBOX, environmentOf, LOCAL, MINI } from "../../fakes/vibest-mock.ts"
import { machineLinkRows, upgradeSpace } from "../../src/machine-links.ts"
import type { VibestEnvironment } from "../../src/vibest-model.ts"
import { answers } from "./case.ts"

const rows = answers("machineLinkRows", (i: { environments: readonly VibestEnvironment[] }) =>
  machineLinkRows(i.environments),
)

const open = answers("upgradeSpace", (i: { spaces: Parameters<typeof upgradeSpace>[0] }) => upgradeSpace(i.spaces))

const plain = { id: "sp1", machine: null, active: false }
const project = { id: "vibest-prj_1", machine: null, active: true }
const remote = { id: "mini-hc/sp2", machine: "mini-hc", active: true }

export const machineLinks = () => [
  rows("a machine that is connected, or that cannot be reached, has no row", {
    environments: [
      environmentOf(MINI, "mac-mini", "connected"),
      environmentOf(DEVBOX, "devbox", "unreachable", "ssh timed out"),
    ],
  }),
  rows("a machine that is connecting says so", { environments: [environmentOf(MINI, "mac-mini", "connecting")] }),
  rows("a machine that needs a login offers the command", {
    environments: [environmentOf(MINI, "mac-mini", "needs_login", "ssh refused the key")],
  }),
  rows("another version offers the upgrade its reason names, there or on this computer, if it names one", {
    environments: [
      environmentOf(MINI, "mac-mini", "needs_upgrade", "too old; run vibest environment upgrade mac-mini"),
      environmentOf(DEVBOX, "devbox", "needs_upgrade", "devbox is newer; update this environment (vibest upgrade)"),
      environmentOf(LOCAL, "vps", "needs_upgrade", "install one release on both environments"),
    ],
  }),
  open("the upgrade runs in a new tab of the open space", { spaces: [{ ...plain, active: true }] }),
  open("while a project or another machine is shown, in a space of this computer", {
    spaces: [remote, project, plain],
  }),
  open("without such a space, in a new one", { spaces: [remote, project] }),
]
