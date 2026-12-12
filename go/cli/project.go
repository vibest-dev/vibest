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
				About: "Clone a git repository (any URL: ssh or https, any host) and record it as a project, here or with --machine on another machine; it clones the default branch, and vibest run --machine still needs the exact commit there. The folder is --directory, or the repository name under ~/code of the machine that clones; a folder that is not empty is refused. Prints the project id and folder as JSON once the clone succeeded, and then git's progress on stderr; a failed clone prints only its error",
				Args: []*Arg{
					{ID: "url", ValueName: "url", Required: true},
					{ID: "machine", Long: "machine", Help: "Clone on this machine (vibest machine ls) instead of here", ValueName: "machine"},
					{ID: "directory", Long: "directory", Help: "The folder to clone into; a relative folder is under ~/code of the machine that clones", ValueName: "directory"},
				},
				Run:     projectClone,
				Returns: []string{"ProjectCloned"},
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
				About: "The projects on this machine, a page at a time. --all includes archived projects. Only the user runs this",
				Args: []*Arg{
					{ID: "all", Long: "all", Help: "Include archived projects", Action: SetTrue},
					{ID: "limit", Long: "limit", Help: "At most this many projects (default 50, at most 500)", ValueName: "integer"},
					{ID: "cursor", Long: "cursor", Help: "Continue after the previous page: its cursor.next", ValueName: "cursor"},
				},
				Run:     projectLs,
				Returns: []string{"project.list"},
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
	return executeAnswerOn(m, nil, "GET", route, nil)
}

func projectCreate(m *Matches) int {
	if refusedToAgent("project create") {
		return 1
	}
	directory, _ := m.Value("directory")
	target, ok := resolveFromCwd(directory)
	if !ok {
		return exitText(noCurrentDir)
	}
	from := m.Values("from")
	for i, source := range from {
		if from[i], ok = resolveFromCwd(source); !ok {
			return exitText(noCurrentDir)
		}
	}
	payload := api.ProjectCreateRequest{Directory: target, Repositories: from}
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		data, created, err := answerAs[api.ProjectCreateResponse](client.WithTimeout(projectCreateTimeout).Answer("POST", api.EndpointProjectCreate.Path, nil, payload))
		if err != nil {
			return 1, err
		}
		var notices []string
		for _, folder := range created.Folders {
			if len(folder.Uncommitted) == 0 {
				continue
			}
			lines := make([]string, len(folder.Uncommitted))
			for i, line := range folder.Uncommitted {
				lines[i] = "  " + line
			}
			notices = append(notices, "warning: "+folder.Source+": uncommitted changes were not copied:\n"+strings.Join(lines, "\n"))
		}
		return printThenNotice(data, notices)
	})
}

func projectClone(m *Matches) int {
	url, _ := m.Value("url")
	machine := m.Optional("machine")
	directory := m.Optional("directory")
	if directory != nil && machine == nil {
		resolved, ok := resolveFromCwd(*directory)
		if !ok {
			return exitText(noCurrentDir)
		}
		directory = &resolved
	}
	caller, ok := callerOf(m)
	if !ok {
		return exitText(noCurrentDir)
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
		var last []byte
		var gitLines []string
		for {
			data, err := stream.NextData()
			if err != nil {
				return 1, err
			}
			if data == nil {
				break
			}
			_, step, err := answerAs[api.ProjectCloneStep](data, nil)
			if err != nil {
				return 1, err
			}
			if step.Progress != nil {
				gitLines = append(gitLines, step.Progress.Progress)
				continue
			}
			last = data
		}
		if last == nil {
			return 1, bridgeError("ProjectCloneFailed: the clone ended without a project")
		}
		return printThenNotice(last, gitLines)
	})
}

func projectAdd(m *Matches) int {
	if refusedToAgent("project add") {
		return 1
	}
	directory, _ := m.Value("directory")
	root, ok := resolveFromCwd(directory)
	if !ok {
		return exitText(noCurrentDir)
	}
	return runVibestWithHeaders(api.UserHeaders(nil), true, func(client *api.Client, _ api.PingResult) (int, error) {
		return printAnswered(client.Answer("POST", api.EndpointProjectAdd.Path, nil, api.ProjectAddRequest{Directory: root}))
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
		return exitText(noCurrentDir)
	}
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		data, moved, err := answerAs[api.ProjectMoveResponse](client.Answer("PATCH", api.EndpointProjectMove.Path, nil, api.ProjectMoveRequest{From: from, To: here}))
		if err != nil {
			return 1, err
		}
		var notices []string
		for _, command := range moved.Manual {
			notices = append(notices, "a worktree of yours still names the old place; to repair it, run: "+command)
		}
		return printThenNotice(data, notices)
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
			return exitText(noCurrentDir)
		}
		found, err := locateProject(resolved)
		if err == nil && found == "" {
			err = errors.New("ProjectNotFound: " + resolved + " is in no git repository")
		}
		if err != nil {
			return exitWith(err)
		}
		project = found
	}
	payload := api.ProjectArchiveRequest{Force: new(m.Flag("force"))}
	route := strings.ReplaceAll(api.EndpointProjectArchive.Path, "{projectId}", sock.EncodeURIComponent(project))
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		data, archived, err := answerAs[api.ProjectArchiveResponse](client.Answer("POST", route, nil, payload))
		if err != nil {
			return 1, err
		}
		var notices []string
		for _, worktree := range archived.KeptWorktrees {
			notices = append(notices, "kept "+worktree+": it has changes; remove it yourself once you no longer need them")
		}
		return printThenNotice(data, notices)
	})
}
