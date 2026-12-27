package cli

import (
	"errors"
	"regexp"
	"slices"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

const sessionRefHelp = "A full session id (ses_…), here or in a connected environment: vibest finds which"

var fullSessionID = regexp.MustCompile(sock.SessionIDPattern)

func sessionIDValue(text string) error {
	if !fullSessionID.MatchString(text) {
		return errors.New("expected a full session id alone, such as ses_0123456789abABCDEFGHIJKLMN; vibest finds its environment")
	}
	return nil
}

func sessionRefs(caller CallerContext, lists ...[]string) ([][]api.SessionRef, error) {
	refs := make([][]api.SessionRef, len(lists))
	if len(slices.Concat(lists...)) == 0 {
		return refs, nil
	}
	known, err := caller.environments()
	if err != nil {
		return nil, err
	}
	for i, ids := range lists {
		for _, id := range ids {
			environmentID, err := environmentOf(caller, id, known)
			if err != nil {
				return nil, err
			}
			refs[i] = append(refs[i], api.SessionRef{EnvironmentID: environmentID, SessionId: id})
		}
	}
	return refs, nil
}

func environmentOf(caller CallerContext, id string, known api.EnvironmentListResponse) (string, error) {
	if len(known.Data) == 0 {
		return known.EnvironmentID, nil
	}
	caller.Minimal = false
	route := strings.Replace(api.EndpointSessionGet.Path, "{sessionId}", id, 1)
	caller.EnvironmentID = nil
	if _, err := requestAt(caller, "GET", route); err == nil {
		return known.EnvironmentID, nil
	}
	for _, each := range known.Data {
		if each.Status != api.EnvironmentInfoStatusConnected {
			continue
		}
		caller.EnvironmentID = &each.EnvironmentID
		if _, err := requestAt(caller, "GET", route); err == nil {
			return each.EnvironmentID, nil
		}
	}
	return "", bridgeError(guidance("SessionNotFound", "no session "+id+" here or in a connected environment", "Run `vibest ls --stopped` and use a listed session id.", "caller"))
}

func sessionCommand() *Command {
	return &Command{
		Name:      "session",
		About:     "Messaging links between sessions",
		LongAbout: "Manage messaging links between sessions in a project",
		Subcommands: []*Command{
			linkCommand("link", "Add", api.EndpointSessionLink),
			linkCommand("unlink", "Remove", api.EndpointSessionUnlink),
		},
	}
}

func linkCommand(name, verb string, endpoint api.Endpoint) *Command {
	return &Command{
		Name:  name,
		About: verb + " messaging links between sessions: positional sessions for all-to-all mutual links, --to for directed links, or --chain for a directed chain",
		Args: []*Arg{
			{ID: "refs", Help: sessionRefHelp, ValueName: "session", Action: Append, Min: 1, Max: Unbounded, Required: true, Validate: sessionIDValue},
			{ID: "to", Long: "to", Help: "Link or unlink directed edges from the positional sessions to each --to session. Repeat for each session", ValueName: "session", Action: Append, Validate: sessionIDValue},
			{ID: "chain", Long: "chain", Help: "Link or unlink directed edges in sequence: first -> second -> third", Action: SetTrue, Conflicts: []string{"to"}},
		},
		Run:     func(m *Matches) int { return sessionLinks(endpoint, m) },
		Returns: []string{endpoint.ID},
	}
}

func sessionLinks(endpoint api.Endpoint, m *Matches) int {
	caller, ok := callerOf(m)
	if !ok {
		return exitText(noCurrentDir)
	}
	found, err := sessionRefs(caller, m.Values("refs"), m.Values("to"))
	if err != nil {
		return exitWith(err)
	}
	refs, to := found[0], found[1]
	var spec api.SessionLinkInputSpec
	switch {
	case m.Flag("chain"):
		spec.Chain = &api.SessionLinkInputSpecChain{Sessions: refs}
	case len(to) == 0:
		spec.Mutual = &api.SessionLinkInputSpecMutual{Sessions: refs}
	default:
		spec.Directed = &api.SessionLinkInputSpecDirected{From: refs, To: to}
	}
	return executeAnswer(m, endpoint.Method, endpoint.Path, api.SessionLinkInput{Spec: spec})
}
