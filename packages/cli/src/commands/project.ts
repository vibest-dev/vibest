import { ProjectKind } from "@vibest/schema/project"
import { Argument, Flag } from "effect/cli"

import { Spec } from "../framework/spec.ts"

export const project = Spec.make("project", {
  group: "Project",
  summary: "The project folder: create, clone, add, move, archive, list, get, search",
  description:
    "This repository's project folder (VIBEST_PROJECT_DIR for agents): preferences.md, notes.md, memories/ and artifacts/. Read and write them with your file tools",
  commands: [
    Spec.make("create", {
      description:
        "For working on several repositories together. One git repository is already a project: cd into it and run vibest. Copies each repository into a new directory, one folder each, and leaves your originals untouched. The new directory must not be inside a git repository. Example: vibest project create ~/work/combo --from ~/code/shop --from ~/code/admin. Only the user runs this",
      params: {
        directory: Argument.String("directory").pipe(
          Argument.withDescription("The project directory to create, or an empty directory to use"),
        ),
        from: Flag.String("from").pipe(
          Flag.withDescription("A git repository to copy in, as a folder named after it. Repeat for each repository"),
          Flag.atLeast(1),
        ),
      },
    }),
    Spec.make("clone", {
      description:
        "Clone a git repository (any URL: ssh or https, any host) and record it as a project, here or with --machine on another machine; it clones the default branch, and vibest run --machine still needs the exact commit there. The folder is --dir, or the repository name under cloneDirectory in vibest.json (default ~/code) of the machine that clones; a folder that is not empty is refused. Prints git's progress on stderr, then the project id and folder",
      params: {
        url: Argument.String("url"),
        machine: Flag.String("machine").pipe(
          Flag.withDescription("Clone on this machine (vibest machine ls) instead of here"),
          Flag.optional,
        ),
        dir: Flag.String("dir").pipe(
          Flag.withDescription(
            "The folder to clone into; with --machine a relative folder is under that machine's cloneDirectory",
          ),
          Flag.optional,
        ),
      },
    }),
    Spec.make("add", {
      description:
        "Record a checkout as a project without opening an entry session, so another machine can run agents in it. Only the user runs this",
      params: { directory: Argument.String("directory").pipe(Argument.withDefault(".")) },
    }),
    Spec.make("move", {
      description:
        "Continue, here, the project recorded at an old directory: same id, memories and sessions. Run it inside the repository at its new place, and only when the old directory is gone. Prints git worktree repair for each of your worktrees outside vibest's. Only the user runs this",
      params: { from: Argument.String("old-directory") },
    }),
    Spec.make("archive", {
      description:
        "Hide a project from vibest: its automations are paused, exited unarchived sessions are archived (a worktree with changes is kept), and it leaves the project list. Its repository and its project folder (memories, notes, artifacts, tasks) are kept, and running vibest in it again brings it back. Refused while it has live sessions, unless --force archives them first. Only the user runs this",
      params: {
        project: Argument.String("project").pipe(
          Argument.withDescription(
            "The project: its id (prj_…), a unique prefix of it, or its directory. Default: here",
          ),
          Argument.withDefault("."),
        ),
        force: Flag.Boolean("force").pipe(
          Flag.withDescription("Archive the project's live sessions too"),
          Flag.withDefault(false),
        ),
      },
    }),
    Spec.make("unarchive", {
      description:
        "Bring back an archived project with the same id, memories, tasks and history. Its paused automations stay paused. Only the user runs this",
      params: {
        project: Argument.String("project").pipe(
          Argument.withDescription("The project: its id (prj_…) or a unique prefix of it"),
        ),
      },
    }),
    Spec.make("list", {
      alias: "ls",
      description:
        "The projects on this machine as JSON: id, directory and archivedAt. --all includes archived projects. Only the user runs this",
      params: {
        all: Flag.Boolean("all").pipe(Flag.withDescription("Include archived projects"), Flag.withDefault(false)),
      },
    }),
    Spec.make("get", {
      description: "The paths of the project folder and of its preferences.md, notes.md, memories and artifacts",
    }),
    Spec.make("search", {
      description: "Search the project folder, ignoring case. Each hit is kind/path:line: text",
      params: {
        query: Argument.String("query"),
        kind: Flag.Literals("kind", ProjectKind.literals).pipe(
          Flag.withDescription("Only this kind: memories or artifacts"),
          Flag.optional,
        ),
      },
    }),
  ],
})
