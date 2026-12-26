package cli

import (
	"encoding/json"
	"errors"
	"math"
	"os"
	"slices"
	"strconv"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

var groups = map[string][2]string{
	"issue":     {"The project's numbered issues", "The project's issues: numbered work items (I-1, I-2, …) with a status, the sessions working on them and their artifacts. Prints JSON"},
	"attention": {"The user's queue of decisions, reviews and blockers", "The user's attention queue: decisions, reviews and blockers that need a person. Every open is its own item. Prints JSON"},
	"workflow":  {"Experimental: scripts that give tasks to agents", "Experimental: a script you write gives tasks to agents. Vibest runs it, waits for the agents and sends you one message with the result. Each agent submits the output of its step"},
}

const maxSafeInteger = 9007199254740991.0

func digits(text string, allowEmpty bool) bool {
	if !allowEmpty && text == "" {
		return false
	}
	for i := 0; i < len(text); i++ {
		if text[i] < '0' || text[i] > '9' {
			return false
		}
	}
	return true
}

func decimal(text string, trailingDot bool) bool {
	unsigned := text
	if strings.HasPrefix(text, "+") || strings.HasPrefix(text, "-") {
		unsigned = text[1:]
	}
	mantissa, exponent, hasExponent := unsigned, "", false
	if i := strings.IndexAny(unsigned, "eE"); i >= 0 {
		mantissa, exponent, hasExponent = unsigned[:i], unsigned[i+1:], true
	}
	mantissaOK := false
	if whole, fraction, ok := strings.Cut(mantissa, "."); ok {
		mantissaOK = digits(whole, true) && digits(fraction, trailingDot) && !(whole == "" && fraction == "")
	} else {
		mantissaOK = digits(mantissa, false)
	}
	if !mantissaOK {
		return false
	}
	if !hasExponent {
		return true
	}
	if strings.HasPrefix(exponent, "+") || strings.HasPrefix(exponent, "-") {
		exponent = exponent[1:]
	}
	return digits(exponent, false)
}

func integer(text string) (int64, error) {
	notNumber := errors.New("Expected a string representing a finite number")
	if !decimal(text, false) {
		return 0, notNumber
	}
	number, err := strconv.ParseFloat(text, 64)
	if err != nil && !errors.Is(err, strconv.ErrRange) {
		return 0, notNumber
	}
	if math.IsInf(number, 0) || math.IsNaN(number) || number != math.Trunc(number) || math.Abs(number) > maxSafeInteger {
		return 0, errors.New("Expected an integer")
	}
	return int64(number), nil
}

func integerValue(text string) error {
	_, err := integer(text)
	return err
}

func nonEmpty(text string) error {
	if text == "" {
		return errEmptyValue
	}
	return nil
}

func (m *Matches) Int(id string) (int64, bool) {
	value, ok := m.Value(id)
	if !ok {
		return 0, false
	}
	number, err := integer(value)
	return number, err == nil
}

func endpointArg(param Param) *Arg {
	arg := &Arg{ID: param.Field, Help: param.Help, Required: param.Required}
	if param.Index >= 0 {
		arg.ValueName = param.Name
		arg.index = param.Index + 1
	} else {
		arg.Long = param.Name
		arg.Short = param.Short
	}
	switch {
	case param.Kind == KindBool:
		arg.Action = SetTrue
	case param.List && param.Index >= 0:
		arg.Action, arg.Min, arg.Max = Append, 1, Unbounded
	case param.List:
		arg.Action = Append
	}
	switch {
	case param.Kind == KindJSON:
		arg.Validate, arg.ValueName = sessionIDValue, "session"
	case param.Kind == KindInt:
		arg.Validate, arg.ValueName = integerValue, "integer"
	case len(param.Choices) > 0:
		arg.Choices = param.Choices
	case param.NonEmpty:
		arg.Validate = nonEmpty
	}
	return arg
}

func endpointCommand(endpoint *Endpoint) *Command {
	cmd := &Command{
		Name:      endpoint.Command[len(endpoint.Command)-1],
		About:     endpoint.Brief,
		LongAbout: endpoint.About,
		Aliases:   endpoint.Aliases,
		Returns:   []string{endpoint.Operation},
		Repeat:    endpoint.Repeat != "",
		Run: func(m *Matches) int {
			return endpointRun(endpoint, m)
		},
	}
	switch endpoint.Output {
	case OutputTerminal:
		cmd.Returns, cmd.Prints = nil, "the terminal's last lines as plain text, not JSON; a note on where the terminal is, when it is in another place, goes to stderr"
	}
	if shortenedRows[endpoint.Operation] != "" {
		cmd.Prints = shortHelp
	}
	for _, param := range endpoint.Params {
		cmd.Args = append(cmd.Args, endpointArg(param))
	}
	if operationNamed(endpoint.Operation).Environment {
		cmd.Args = append(cmd.Args, environmentFlag())
	}
	return cmd
}

func graft(parent *Command, path []string, leaf *Command) {
	if len(path) == 0 {
		parent.Subcommands = append(parent.Subcommands, leaf)
		return
	}
	group := parent.subcommand(path[0])
	if group == nil {
		about := groups[path[0]]
		group = &Command{Name: path[0], About: about[0], LongAbout: about[1]}
		parent.Subcommands = append(parent.Subcommands, group)
	}
	graft(group, path[1:], leaf)
}

type endpointRequest struct {
	method string
	path   string
	query  string
	body   *sock.Object
}

type callAnswer struct {
	data []byte
}

func paramValue(param Param, m *Matches) (any, bool, bool) {
	switch {
	case param.Kind == KindBool && param.Flag != "":
		return param.Flag, m.Flag(param.Field), true
	case param.Kind == KindBool:
		_, given := m.Value(param.Field)
		return m.Flag(param.Field), given, true
	case param.Kind == KindInt:
		number, ok := m.Int(param.Field)
		return json.Number(strconv.FormatInt(number, 10)), ok, true
	case param.Kind == KindJSON:
		return sessionsValue(m, m.Values(param.Field))
	case param.List:
		raws := m.Values(param.Field)
		if len(raws) == 0 {
			return nil, false, true
		}
		items := make([]any, len(raws))
		for i, raw := range raws {
			item, ok := textValue(param, raw)
			if !ok {
				return nil, false, false
			}
			items[i] = item
		}
		return items, true, true
	}
	raw, present := m.Value(param.Field)
	if !present {
		return nil, false, true
	}
	value, ok := textValue(param, raw)
	return value, true, ok
}

func sessionsValue(m *Matches, ids []string) (any, bool, bool) {
	caller, ok := callerOf(m)
	if !ok {
		exitText(noCurrentDir)
		return nil, false, false
	}
	refs, err := sessionRefs(caller, ids)
	if err != nil {
		exitWith(err)
		return nil, false, false
	}
	return refs[0], len(ids) > 0, true
}

func textValue(param Param, raw string) (any, bool) {
	if param.File {
		return fileValue(param, raw)
	}
	if param.Stdin {
		read := readTextInput
		if param.Empty {
			read = readText
		}
		text, err := read(raw, param.Name)
		if err != nil {
			exitWith(err)
			return nil, false
		}
		return text, true
	}
	return raw, true
}

func fileValue(param Param, raw string) (any, bool) {
	text := "-"
	if raw != "-" {
		data, err := os.ReadFile(raw)
		if err != nil {
			exitText(guidance("InvalidInput", "cannot read the "+param.Name+" file "+raw+": "+sock.OSErrorText(err), "Give a file that exists, or - to read it from stdin; nothing was sent.", "caller"))
			return nil, false
		}
		text = sock.LossyUTF8(data)
	}
	content, err := readTextInput(text, param.Name)
	if err != nil {
		exitWith(err)
		return nil, false
	}
	if param.Into == "" {
		return content, true
	}
	fixed, _ := sock.ParseJSON([]byte(param.Fixed))
	object, _ := fixed.(*sock.Object)
	return object.Set(param.Into, content), true
}

func queryText(value any) string {
	if text, ok := value.(string); ok {
		return text
	}
	return sock.JSON(value)
}

func singleValue(param Param, raw string) (any, bool) {
	if param.Kind == KindInt {
		number, err := integer(raw)
		return json.Number(strconv.FormatInt(number, 10)), err == nil
	}
	return textValue(param, raw)
}

func (r endpointRequest) clone() endpointRequest {
	out := r
	if r.body != nil {
		out.body = ordered(r.body.Keys(), r.body)
	}
	return out
}

func applyParam(request *endpointRequest, param Param, value any) {
	switch param.Place {
	case PlacePath:
		request.path = strings.ReplaceAll(request.path, "{"+param.Field+"}", sock.EncodeURIComponent(queryText(value)))
	case PlaceQuery:
		items, isList := value.([]any)
		if !isList {
			items = []any{value}
		}
		for _, item := range items {
			if request.query == "" {
				request.query = "?"
			} else {
				request.query += "&"
			}
			request.query += param.Field + "=" + sock.EncodeURIComponent(queryText(item))
		}
	case PlaceBody:
		if request.body != nil {
			request.body.Set(param.Field, value)
		}
	}
}

func buildRequests(endpoint *Endpoint, m *Matches) ([]endpointRequest, bool) {
	base := endpointRequest{method: endpoint.Method, path: endpoint.Path}
	if endpoint.HasBody {
		base.body = sock.NewObject()
	}
	var repeated *Param
	for i := range endpoint.Params {
		param := endpoint.Params[i]
		if endpoint.Repeat != "" && param.Field == endpoint.Repeat {
			repeated = &endpoint.Params[i]
			continue
		}
		value, present, ok := paramValue(param, m)
		if !ok {
			return nil, false
		}
		if !present && param.Default != nil {
			value, _ = sock.ParseJSON([]byte(*param.Default))
			present = true
		}
		if !present {
			continue
		}
		applyParam(&base, param, value)
	}
	if repeated == nil {
		return []endpointRequest{base}, true
	}
	raws := m.Values(repeated.Field)
	requests := make([]endpointRequest, 0, len(raws))
	for _, raw := range raws {
		value, ok := singleValue(*repeated, raw)
		if !ok {
			return nil, false
		}
		request := base.clone()
		applyParam(&request, *repeated, value)
		requests = append(requests, request)
	}
	return requests, true
}

func ordered(order []string, body *sock.Object) *sock.Object {
	out := sock.NewObject()
	for _, field := range order {
		if value, ok := body.Get(field); ok {
			out.Set(field, value)
		}
	}
	return out
}

func (r endpointRequest) orderedBody(endpoint *Endpoint, requestID string) any {
	if r.body == nil {
		return nil
	}
	body := ordered(r.body.Keys(), r.body)
	if requestID != "" {
		body.Set("requestId", requestID)
	}
	return ordered(endpoint.Body, body)
}

func send(client *api.Client, endpoint *Endpoint, request endpointRequest, requestID string) (callAnswer, error) {
	data, err := client.Answer(request.method, request.path+request.query, nil, request.orderedBody(endpoint, requestID))
	return callAnswer{data}, err
}

func emptyAnswer(endpoint *Endpoint, request endpointRequest) string {
	if endpoint.Preflight {
		return "InvalidResponse: failed to decode JSON response for " + request.path + ": EOF while parsing a value at line 1 column 0"
	}
	return malformedResponse
}

func printEndpoint(endpoint *Endpoint, request endpointRequest, m *Matches, got callAnswer) int {
	if endpoint.Output == OutputNone {
		return 0
	}
	if len(got.data) == 0 {
		return exitText(emptyAnswer(endpoint, request))
	}
	if endpoint.Output == OutputTerminal {
		value, err := parseAnswer(got.data)
		if err != nil {
			return exitWith(err)
		}
		return printTerminal(value)
	}
	printAnswer(got.data)
	return 0
}

func terminalTarget(target *sock.Object) string {
	keys := slices.Clone(target.Keys())
	slices.Sort(keys)
	if len(keys) == 1 {
		value, _ := target.Get(keys[0])
		return value.(string)
	}
	parts := make([]string, len(keys))
	for i, key := range keys {
		value, _ := target.Get(key)
		parts[i] = key + "=" + value.(string)
	}
	return strings.Join(parts, " ")
}

func printTerminal(value any) int {
	notes, text, ok := terminalLines(value)
	if !ok {
		return exitText(unexpectedPayload)
	}
	for _, note := range notes {
		notice(note)
	}
	WriteStdoutLine(text)
	return 0
}

func member(value any, key string) any {
	object, _ := value.(*sock.Object)
	got, _ := object.Get(key)
	return got
}

func terminalLines(value any) ([]string, string, bool) {
	if _, ok := value.(*sock.Object); !ok {
		return nil, "", false
	}
	text, ok := member(value, "text").(string)
	if !ok {
		return nil, "", false
	}
	var notes []string
	if terminal := member(value, "terminal"); terminal != nil {
		if _, ok := terminal.(*sock.Object); !ok {
			return nil, "", false
		}
		if member(terminal, "environmentId") == nil {
			target, ok := member(terminal, "target").(*sock.Object)
			if !ok {
				return nil, "", false
			}
			for _, key := range target.Keys() {
				if item, _ := target.Get(key); !isString(item) {
					return nil, "", false
				}
			}
			if target.Len() > 0 {
				notes = append(notes, "terminal here: "+terminalTarget(target))
			}
		}
	}
	if view := member(value, "view"); view != nil {
		shown, ok := view.(string)
		if !ok {
			return nil, "", false
		}
		notes = append(notes, "not shown here: "+shown)
	}
	return notes, text, true
}

func isString(value any) bool {
	_, ok := value.(string)
	return ok
}

func endpointRun(endpoint *Endpoint, m *Matches) int {
	requests, ok := buildRequests(endpoint, m)
	if !ok {
		return 1
	}
	caller, ok := callerOf(m)
	if !ok {
		return exitText(noCurrentDir)
	}
	code := 0
	for _, request := range requests {
		got, ok := endpointCall(endpoint, request, caller)
		if !ok {
			code = 1
			continue
		}
		short, err := shortened(caller, endpoint.Operation, got.data)
		if err != nil {
			exitWith(err)
			code = 1
			continue
		}
		if printEndpoint(endpoint, request, m, callAnswer{short}) != 0 {
			code = 1
		}
	}
	return code
}

func endpointCall(endpoint *Endpoint, request endpointRequest, caller CallerContext) (callAnswer, bool) {
	switch {
	case endpoint.RequestID:
		return withRequested(caller, func(client *api.Client, _ api.PingResult, requestID string) (callAnswer, error) {
			return send(client, endpoint, request, requestID)
		})
	case endpoint.Preflight:
		client, _, err := connectAPI(caller)
		if err != nil {
			dispatchConnectError(err)
			return callAnswer{}, false
		}
		got, err := send(client, endpoint, request, "")
		if err == nil {
			return got, true
		}
		if apiErr, ok := asAPIError(err); ok && apiErr.Kind == api.ErrDecode {
			exitWith(apiErr)
		} else {
			exitText(rawErrorLine(err))
		}
		return callAnswer{}, false
	}
	data, err := answerAutostart(caller, request.method, request.path+request.query, request.orderedBody(endpoint, ""))
	if err != nil {
		exitWith(err)
		return callAnswer{}, false
	}
	return callAnswer{data}, true
}
