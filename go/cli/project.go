package cli

func projectCommand() *Command {
	return &Command{
		Name:                "project",
		About:               "Projects: create, clone, add, move, archive, ls",
		LongAbout:           "This repository's project folder (VIBEST_PROJECT_DIR for agents): preferences.md, notes.md, memory/ and artifacts/. Read and write them with your file tools",
		SubcommandRequired:  true,
		ArgRequiredElseHelp: true,
		Subcommands: []*Command{
			{
				Name:  "create",
				About: "For working on several repositories together. One git repository is already a project: cd into it and run vibest. Copies each repository into a new directory, one folder each, and leaves your originals untouched. The new directory must not be inside a git repository. Example: vibest project create ~/work/combo --from ~/code/shop --from ~/code/admin. Only the user runs this",
				Args: []*Arg{
					{ID: "directory", Help: "The project directory to create, or an empty directory to use", ValueName: "DIRECTORY", Required: true},
					{ID: "from", Long: "from", Help: "A git repository to copy in, as a folder named after it. Repeat for each repository", ValueName: "FROM", Action: Append, Required: true},
				},
				Run: projectCreate,
			},
			{
				Name:  "clone",
				About: "Clone a git repository (any URL: ssh or https, any host) and record it as a project, here or with --machine on another machine; it clones the default branch, and vibest run --machine still needs the exact commit there. The folder is --dir, or the repository name under cloneDirectory in vibest.json (default ~/code) of the machine that clones; a folder that is not empty is refused. Prints git's progress on stderr, then the project id and folder",
				Args: []*Arg{
					{ID: "url", ValueName: "URL", Required: true},
					{ID: "machine", Long: "machine", Help: "Clone on this machine (vibest machine ls) instead of here", ValueName: "MACHINE"},
					{ID: "dir", Long: "dir", Help: "The folder to clone into; with --machine a relative folder is under that machine's cloneDirectory", ValueName: "DIR"},
				},
				Run: projectClone,
			},
			{
				Name:  "add",
				About: "Record a checkout as a project without opening an entry session, so another machine can run agents in it. Only the user runs this",
				Args: []*Arg{
					{ID: "directory", ValueName: "DIRECTORY", Defaults: []string{"."}},
				},
				Run: projectAdd,
			},
			{
				Name:  "move",
				About: "Continue, here, the project recorded at an old directory: same id, memory and sessions. Run it inside the repository at its new place, and only when the old directory is gone. Prints git worktree repair for each of your worktrees outside vibest's. Only the user runs this",
				Args: []*Arg{
					{ID: "old_directory", ValueName: "OLD_DIRECTORY", Required: true},
				},
				Run: projectMove,
			},
			{
				Name:  "archive",
				About: "Hide a project from vibest: its automations are paused, exited unarchived sessions are archived (a worktree with changes is kept), and it leaves the project list. Its repository and its project folder (memory, notes, artifacts, issues) are kept, and running vibest in it again brings it back. Refused while it has live sessions, unless --force archives them first. Only the user runs this",
				Args: []*Arg{
					{ID: "project", Help: "The project: its id (prj_…), a unique prefix of it, or its directory. Default: here", ValueName: "PROJECT", Defaults: []string{"."}},
					{ID: "force", Long: "force", Help: "Archive the project's live sessions too", Action: SetTrue},
				},
				Run: projectArchive,
			},
			{
				Name:  "ls",
				About: "The projects on this machine as JSON: id, directory and archivedAt. --all includes archived projects. Only the user runs this",
				Args: []*Arg{
					{ID: "all", Long: "all", Help: "Include archived projects", Action: SetTrue},
				},
				Run: projectLs,
			},
		},
	}
}

func projectCreate(m *Matches) int {
	return notPorted(m)
}

func projectClone(m *Matches) int {
	return notPorted(m)
}

func projectAdd(m *Matches) int {
	return notPorted(m)
}

func projectMove(m *Matches) int {
	return notPorted(m)
}

func projectArchive(m *Matches) int {
	return notPorted(m)
}

func projectLs(m *Matches) int {
	return notPorted(m)
}
