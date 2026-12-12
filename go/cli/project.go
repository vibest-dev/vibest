package cli

import (
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func projectCommand() *Command {
	return &Command{
		Name:      "project",
		About:     "Projects: create, clone, add, move, archive, ls",
		LongAbout: "This repository's project folder (agents find its path in their session facts): preferences.md, notes.md, memory/ and artifacts/. Read and write them with your file tools",
		Subcommands: []*Command{
			{
				Name:  "create",
				About: "For working on several repositories together. One git repository is already a project: cd into it and run vibest. Copies each repository into a new directory, one folder each, and leaves your originals untouched. The new directory must not be inside a git repository. Example: vibest project create ~/work/combo --from ~/code/shop --from ~/code/admin. Only the user runs this",
				Args: []*Arg{
					{ID: "directory", Help: "The project directory to create, or an empty directory to use", ValueName: "directory", Required: true},
					{ID: "from", Long: "from", Help: "A git repository to copy in, as a folder named after it. Repeat for each repository", ValueName: "from", Action: Append, Required: true},
				},
				Run:     projectCreate,
				Returns: []string{"project.create"},
			},
			{
				Name:  "clone",
				About: "Clone a git repository (any URL: ssh or https, any host) and record it as a project, here or with --machine on another machine; it clones the default branch, and vibest run --machine still needs the exact commit there. The folder is --directory, or the repository name under ~/code of the machine that clones; a folder that is not empty is refused. Prints git's progress on stderr, then the project id and folder",
				Args: []*Arg{
					{ID: "url", ValueName: "url", Required: true},
					{ID: "machine", Long: "machine", Help: "Clone on this machine (vibest machine ls) instead of here", ValueName: "machine"},
					{ID: "directory", Long: "directory", Help: "The folder to clone into; a relative folder is under ~/code of the machine that clones", ValueName: "directory"},
				},
				Run:     projectClone,
				Returns: []string{"project.clone"},
			},
			{
				Name:  "add",
				About: "Record a checkout as a project without opening a session, so another machine can run agents in it (the project.add operation). Only the user runs this",
				Args: []*Arg{
					{ID: "directory", ValueName: "directory", Defaults: []string{"."}},
				},
				Run:     projectAdd,
				Returns: []string{"project.add"},
			},
			{
				Name:  "move",
				About: "Continue, here, the project recorded at an old directory: same id, memory and sessions. Run it inside the repository at its new place, and only when the old directory is gone. Prints git worktree repair for each of your worktrees outside vibest's. Only the user runs this",
				Args: []*Arg{
					{ID: "old_directory", ValueName: "old-directory", Required: true},
				},
				Run:     projectMove,
				Returns: []string{"project.move"},
			},
			{
				Name:  "archive",
				About: "Hide a project from vibest: its automations are paused, exited unarchived sessions are archived (a worktree with changes is kept), and it leaves the project list. Its repository and its project folder (memory, notes, artifacts, issues) are kept, and running vibest in it again brings it back. Refused while it has live sessions, unless --force archives them first. Only the user runs this",
				Args: []*Arg{
					{ID: "project", Help: "The project: its id (prj_…), a unique prefix of it, or a folder in it. Default: here", ValueName: "project", Defaults: []string{"."}},
					{ID: "force", Long: "force", Help: "Archive the project's live sessions too", Action: SetTrue},
				},
				Run:     projectArchive,
				Returns: []string{"project.archive"},
			},
			{
				Name:  "ls",
				About: "The projects on this machine as JSON, a page at a time: {data, cursor}, each with projectId, directory, archivedAt and repositories (path and identity); pass cursor.next as --cursor for the next page. --all includes archived projects. Only the user runs this",
				Args: []*Arg{
					{ID: "all", Long: "all", Help: "Include archived projects", Action: SetTrue},
					{ID: "limit", Long: "limit", Help: "At most this many projects (default 50, at most 500)", ValueName: "integer"},
					{ID: "cursor", Long: "cursor", Help: "Continue after the previous page: its cursor.next", ValueName: "cursor"},
				},
				Run:     projectLs,
				Returns: []string{"project.list"}, Spills: true,
			},
		},
	}
}

const projectCreateTimeout = 300 * time.Second

func projectLs(m *Matches) int {
	if refusedToAgent("project ls") {
		return 1
	}
	route := buildQuery("/api/project", queryParam{"archived", new(strconv.FormatBool(m.Flag("all")))}, queryParam{"limit", m.Optional("limit")}, queryParam{"cursor", m.Optional("cursor")})
	return executeGetJSONLine(m, route, expectPage)
}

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
	payload := api.ProjectCreateRequest{Directory: target, Repositories: from}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var created api.ProjectCreateResponse
		if err := client.WithTimeout(projectCreateTimeout).PostJSON(api.EndpointProjectCreate.Path, payload, &created); err != nil {
			return 1, err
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
		return printJSON(created)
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

func projectAdd(m *Matches) int {
	if refusedToAgent("project add") {
		return 1
	}
	directory, _ := m.Value("directory")
	root, ok := resolveFromCwd(directory)
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	return runVibestWithHeaders(api.UserHeaders(nil), true, func(client *api.Client, _ api.PingResult) (int, error) {
		var opened api.ProjectAddResponse
		if err := client.PostJSON(api.EndpointProjectAdd.Path, api.ProjectAddRequest{Directory: root}, &opened); err != nil {
			return 1, err
		}
		return printJSON(opened)
	})
}

func projectMove(m *Matches) int {
	if refusedToAgent("project move") {
		return 1
	}
	old, _ := m.Value("old_directory")
	from, ok := resolveFromCwd(old)
	here, okHere := currentDirectory()
	if !ok || !okHere {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var moved api.ProjectMoveResponse
		if err := client.PatchJSON(api.EndpointProjectMove.Path, api.ProjectMoveRequest{From: from, To: here}, &moved); err != nil {
			return 1, err
		}
		for _, command := range moved.Manual {
			WriteStderrLine("a worktree of yours still names the old place; to repair it, run: " + command)
		}
		return printJSON(moved)
	})
}

func projectArchive(m *Matches) int {
	if refusedToAgent("project archive") {
		return 1
	}
	project, _ := m.Value("project")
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
		var archived api.ProjectArchiveResponse
		if err := client.PostJSON(route, payload, &archived); err != nil {
			return 1, err
		}
		for _, worktree := range archived.KeptWorktrees {
			WriteStderrLine("kept " + worktree + ": it has changes; remove it yourself once you no longer need them")
		}
		return printJSON(archived)
	})
}
