package cli

import (
	"errors"
	"regexp"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

const sessionRefHelp = `One JSON object per reference, e.g. '{"environmentId":"00000000-0000-4000-8000-000000000001","sessionId":"ses_0123456789abABCDEFGHIJKLMN"}'`

var fullSessionID = regexp.MustCompile(sock.SessionIDPattern)

func parseSessionRef(raw string) (api.SessionRef, error) {
	value, err := sock.ParseJSON([]byte(raw))
	object, ok := value.(*sock.Object)
	if err != nil || !ok || object.Len() != 2 {
		return api.SessionRef{}, errors.New("expected a JSON object with environmentId and sessionId")
	}
	id, _ := member(object, "environmentId").(string)
	if err := environmentIDValue(id); err != nil {
		return api.SessionRef{}, err
	}
	sessionID, _ := member(object, "sessionId").(string)
	if !fullSessionID.MatchString(sessionID) {
		return api.SessionRef{}, errors.New("expected a full sessionId (ses_…)")
	}
	return api.SessionRef{EnvironmentID: id, SessionId: sessionID}, nil
}

func sessionRefs(values []string) ([]api.SessionRef, error) {
	var refs []api.SessionRef
	for _, raw := range values {
		ref, err := parseSessionRef(raw)
		if err != nil {
			return nil, err
		}
		refs = append(refs, ref)
	}
	return refs, nil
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
		About: verb + " messaging links between sessions: positional references for all-to-all mutual links, --to for directed links, or --chain for a directed chain",
		Args: []*Arg{
			{ID: "refs", Help: sessionRefHelp, ValueName: "json", Action: Append, Min: 1, Max: Unbounded, Required: true},
			{ID: "to", Long: "to", Help: "Link or unlink directed edges from the positional sessions to each --to session. Repeat for each JSON reference", ValueName: "json", Action: Append},
			{ID: "chain", Long: "chain", Help: "Link or unlink directed edges in sequence: first -> second -> third", Action: SetTrue, Conflicts: []string{"to"}},
		},
		Run:     func(m *Matches) int { return sessionLinks(endpoint, m) },
		Returns: []string{endpoint.ID},
	}
}

func sessionLinks(endpoint api.Endpoint, m *Matches) int {
	refs, err := sessionRefs(m.Values("refs"))
	if err != nil {
		return invalidInput(m, err.Error())
	}
	to, err := sessionRefs(m.Values("to"))
	if err != nil {
		return invalidInput(m, "--to: "+err.Error())
	}
	var spec api.SessionLinkInputSpec
	switch {
	case m.Flag("chain"):
		spec.Chain = &api.SessionLinkInputSpecChain{Sessions: refs}
	case len(to) == 0:
		spec.Mutual = &api.SessionLinkInputSpecMutual{Sessions: refs}
	default:
		spec.Directed = &api.SessionLinkInputSpecDirected{From: refs, To: to}
	}
	caller, ok := callerOf(m)
	if !ok {
		return exitText(noCurrentDir)
	}
	if !caller.locateProject() {
		return 1
	}
	data, err := answerAutostart(caller, endpoint.Method, endpoint.Path, api.SessionLinkInput{Spec: spec})
	if err == nil {
		_, err = printAnswer(data)
	}
	if err != nil {
		return exitWith(err)
	}
	return 0
}
