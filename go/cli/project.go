package cli

import (
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func projectCommand() *Command {
	return &Command{
		Name:      "project",
		About:     "Projects: create, clone, open, move, archive, list",
		LongAbout: "This repository's project folder (VIBEST_PROJECT_DIR for agents): preferences.md, notes.md, memory/ and artifacts/. Read and write them with your file tools",
		Subcommands: []*Command{
			{
				Name:      "create",
				Operation: api.EndpointProjectCreate.ID,
				About:     "For working on several repositories together. One git repository is already a project: cd into it and run vibest. Copies each repository into a new directory, one folder each, and leaves your originals untouched. The new directory must not be inside a git repository. Example: vibest project create ~/work/combo --from ~/code/shop --from ~/code/admin. A relative directory is taken from here. Only the user runs this",
				Args: []*Arg{
					{ID: "directory", Help: "The project directory to create, or an empty directory to use", ValueName: "directory", Required: true},
					{ID: "from", Long: "from", Help: "A git repository to copy in, as a folder named after it. Repeat for each repository", ValueName: "FROM", Action: Append, Required: true},
				},
				Run: projectCreate,
			},
			{
				Name:  "clone",
				About: "Clone a git repository (any URL: ssh or https, any host) and record it as a project, here or with --machine on another machine; it clones the default branch, and vibest run --machine still needs the exact commit there. The folder is --directory, or the repository name under cloneDirectory in vibest.json (default ~/code) of the machine that clones; a folder that is not empty is refused. Prints git's progress on stderr, then the project id and folder",
				Args: []*Arg{
					{ID: "url", ValueName: "URL", Required: true},
					{ID: "machine", Long: "machine", Help: "Clone on this machine (vibest machine list) instead of here", ValueName: "MACHINE"},
					{ID: "directory", Long: "directory", Help: "The folder to clone into; with --machine a relative folder is under that machine's cloneDirectory", ValueName: "DIRECTORY"},
				},
				Run: projectClone,
			},
			{
				Name:      "open",
				Operation: api.EndpointProjectOpen.ID,
				About:     "Record a checkout as a project without opening an entry session, so another machine can run agents in it. Only the user runs this",
				Args: []*Arg{
					{ID: "directory", Help: "A folder of the checkout; a relative one is taken from here", ValueName: "directory", Defaults: []string{"."}},
				},
				Run: projectOpen,
			},
			{
				Name:      "move",
				Operation: api.EndpointProjectMove.ID,
				About:     "Continue, here, the project recorded at an old directory: same id, memory and sessions. Run it inside the repository at its new place, and only when the old directory is gone. Prints git worktree repair for each of your worktrees outside vibest's. Only the user runs this",
				Args: []*Arg{
					{ID: "from", Help: "The project's old directory; its new directory is this one", ValueName: "from", Required: true},
				},
				Run: projectMove,
			},
			{
				Name:      "archive",
				Operation: api.EndpointProjectArchive.ID,
				About:     "Hide a project from vibest: its automations are paused, exited unarchived sessions are archived (a worktree with changes is kept), and it leaves the project list. Its repository and its project folder (memory, notes, artifacts, issues) are kept, and running vibest in it again brings it back. Refused while it has live sessions, unless --force archives them first. Only the user runs this",
				Args: []*Arg{
					{ID: "projectId", Help: "The project: its id (prj_…), a unique prefix of it, or a folder in it. Default: here", ValueName: "projectId", Defaults: []string{"."}},
					{ID: "force", Long: "force", Help: "Archive the project's live sessions too", Action: SetTrue},
				},
				Run: projectArchive,
			},
		},
	}
}

const projectCreateTimeout = 300 * time.Second

func projectCreate(m *Matches) int {
	if refusedToAgent("project create") {
		return 1
	}
	directory, _ := m.Value("directory")
	target, ok := resolveFromCwd(directory)
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	from := m.Values("from")
	for i, source := range from {
		if from[i], ok = resolveFromCwd(source); !ok {
			WriteStderrLine(noCurrentDir)
			return 1
		}
	}
	payload := api.ProjectCreateRequest{Directory: target, From: from}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var raw any
		if err := client.WithTimeout(projectCreateTimeout).PostJSON(api.EndpointProjectCreate.Path, payload, &raw); err != nil {
			return 1, err
		}
		var created api.ProjectCreateResponse
		if err := json.Unmarshal([]byte(sock.JSON(raw)), &created); err != nil {
			return 1, bridgeError(unexpectedPayload)
		}
		for _, folder := range created.Folders {
			if len(folder.Uncommitted) == 0 {
				continue
			}
			lines := make([]string, len(folder.Uncommitted))
			for i, line := range folder.Uncommitted {
				lines[i] = "  " + line
			}
			WriteStderrLine("warning: " + folder.Source + ": uncommitted changes were not copied:\n" + strings.Join(lines, "\n"))
		}
		return printJSON(raw)
	})
}

func projectClone(m *Matches) int {
	url, _ := m.Value("url")
	machine := m.Optional("machine")
	directory := m.Optional("directory")
	if directory != nil && machine == nil {
		resolved, ok := resolveFromCwd(*directory)
		if !ok {
			WriteStderrLine(noCurrentDir)
			return 1
		}
		directory = &resolved
	}
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	headers := caller.apiHeaders()
	headers.Machine = machine
	payload := api.ProjectCloneRequest{Url: url, Directory: directory}
	return runVibestWithHeaders(headers, !caller.isSession(), func(client *api.Client, ping api.PingResult) (int, error) {
		stream, err := client.PostSSE(api.EndpointProjectClone.Path, payload)
		if err != nil {
			return 1, err
		}
		defer stream.Close()
		var last *api.ProjectCloneStep
		for {
			var step api.ProjectCloneStep
			more, err := stream.Next(&step)
			if err != nil {
				return 1, err
			}
			if !more {
				break
			}
			if step.Progress != nil {
				WriteStderrLine(step.Progress.Progress)
			}
			last = &step
		}
		if last == nil || last.ProjectId == nil {
			return 1, bridgeError("ProjectCloneFailed: the clone ended without a project")
		}
		return printJSON(cloneOutput(last.ProjectId.ProjectId, last.ProjectId.Directory, machine))
	})
}

func cloneOutput(projectID, directory string, machine *string) *sock.Object {
	out := sock.NewObject().Set("projectId", projectID).Set("directory", directory)
	if machine != nil {
		out.Set("machine", *machine)
	}
	return out
}

func projectOpen(m *Matches) int {
	if refusedToAgent("project open") {
		return 1
	}
	directory, _ := m.Value("directory")
	root, ok := resolveFromCwd(directory)
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	return runVibestWithHeaders(api.CLIHeaders(nil), true, func(client *api.Client, _ api.PingResult) (int, error) {
		var opened any
		if err := client.PostJSON(api.EndpointProjectOpen.Path, api.ProjectOpenRequest{Directory: root}, &opened); err != nil {
			return 1, err
		}
		return printJSON(opened)
	})
}

func projectMove(m *Matches) int {
	if refusedToAgent("project move") {
		return 1
	}
	old, _ := m.Value("from")
	from, ok := resolveFromCwd(old)
	here, okHere := currentDirectory()
	if !ok || !okHere {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var moved any
		if err := client.PatchJSON(api.EndpointProjectMove.Path, api.ProjectMoveRequest{From: from, Directory: here}, &moved); err != nil {
			return 1, err
		}
		manual, _ := member(moved, "manual").([]any)
		for _, command := range manual {
			if text, ok := command.(string); ok {
				WriteStderrLine("a worktree of yours still names the old place; to repair it, run: " + text)
			}
		}
		return printJSON(moved)
	})
}

func projectArchive(m *Matches) int {
	if refusedToAgent("project archive") {
		return 1
	}
	project, _ := m.Value("projectId")
	if !isProjectPrefix(project) {
		resolved, ok := resolveFromCwd(project)
		if !ok {
			WriteStderrLine(noCurrentDir)
			return 1
		}
		found, err := locateProject(resolved)
		if err == nil && found == "" {
			err = errors.New("ProjectNotFound: " + resolved + " is in no git repository")
		}
		if err != nil {
			WriteStderrLine(err.Error())
			return 1
		}
		project = found
	}
	payload := api.ProjectArchiveRequest{Force: new(m.Flag("force"))}
	route := strings.ReplaceAll(api.EndpointProjectArchive.Path, "{projectId}", sock.EncodeURIComponent(project))
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var archived any
		if err := client.PostJSON(route, payload, &archived); err != nil {
			return 1, err
		}
		kept, _ := member(archived, "keptWorktrees").([]any)
		for _, worktree := range kept {
			if text, ok := worktree.(string); ok {
				WriteStderrLine("kept " + text + ": it has changes; remove it yourself once you no longer need them")
			}
		}
		return printJSON(archived)
	})
}
