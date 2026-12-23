import { archiveFailure, archiveOffer } from "../../src/archive-failure.ts"
import { projectCard, tailFolder } from "../../src/project-card.ts"
import { answers } from "./case.ts"
import { groupOf, type Scenario } from "./scenario.ts"

const card = answers("projectCard", (i: { scenario: Scenario; project: string; home: string }) =>
  projectCard(groupOf(i.scenario, i.project), i.home),
)

const tail = answers("tailFolder", (i: { folder: string }) => tailFolder(i.folder))
const failure = answers("archiveFailure", (i: { machine: string | null }) => archiveFailure(i.machine))

const offer = answers("archiveOffer", (i: { force: boolean; refused: Parameters<typeof archiveOffer>[1] }) =>
  archiveOffer(i.force, i.refused),
)

const home = "/Users/me"
const live = { tag: "ProjectArchiveRefused", reason: { type: "live_sessions" } }

export const projectCards = () => [
  card(
    "the card names each machine with its folder, this computer's under ~, and counts the agents that run and work",
    {
      scenario: "machines",
      project: "github.com/acme/vibest",
      home,
    },
  ),
  card("the card says that agents wait for the person", { scenario: "focus", project: "h/focus", home }),
  card("no agent runs in the project", { scenario: "machines", project: "h/tool", home }),
  tail("a short folder is written whole", { folder: "~/code/shop" }),
  tail("a long one shows its last two parts", {
    folder: "/private/tmp/claude-501/s/047855196667/scratchpad/demo-repo",
  }),
  offer("archiving a project with running sessions asks first", { force: false, refused: live }),
  offer("a refusal after the person agreed is reported, not asked about again", { force: true, refused: live }),
  offer("any other refusal is reported", {
    force: false,
    refused: { tag: "ProjectArchiveRefused", reason: { type: "session_archive_failed" } },
  }),
  failure("the machine that could not archive its part is named", { machine: "mini" }),
  failure("this machine", { machine: null }),
]
