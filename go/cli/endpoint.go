package cli

import (
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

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

func findEndpoint(path []string) *Endpoint {
	for i := range Endpoints {
		if strings.Join(Endpoints[i].Command, " ") == strings.Join(path, " ") {
			return &Endpoints[i]
		}
	}
	return nil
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
		Run: func(m *Matches) int {
			return endpointRun(endpoint, m)
		},
	}
	for _, param := range endpoint.Params {
		cmd.Args = append(cmd.Args, endpointArg(param))
	}
	return cmd
}

type endpointRequest struct {
	method string
	path   string
	query  string
	body   *sock.Object
}

type callAnswer struct {
	value   any
	present bool
}

func paramValue(param Param, m *Matches) (any, bool, bool) {
	switch {
	case param.Kind == KindBool:
		_, given := m.Value(param.Field)
		return m.Flag(param.Field), given, true
	case param.Kind == KindInt:
		number, ok := m.Int(param.Field)
		return json.Number(strconv.FormatInt(number, 10)), ok, true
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

func textValue(param Param, raw string) (any, bool) {
	if param.Stdin {
		return readTextInput(raw, param.Name)
	}
	return raw, true
}

func queryText(value any) string {
	if text, ok := value.(string); ok {
		return text
	}
	return sock.JSON(value)
}

func buildRequest(endpoint *Endpoint, m *Matches) (endpointRequest, bool) {
	request := endpointRequest{method: endpoint.Method, path: endpoint.Path}
	if endpoint.HasBody {
		request.body = sock.NewObject()
	}
	for _, param := range endpoint.Params {
		value, present, ok := paramValue(param, m)
		if !ok {
			return request, false
		}
		if !present && param.Default != nil {
			value, _ = sock.ParseJSON([]byte(*param.Default))
			present = true
		}
		if !present {
			continue
		}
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
	return request, true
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
		body.Set("request", requestID)
	}
	return ordered(endpoint.Body, body)
}

func send(client *api.Client, endpoint *Endpoint, request endpointRequest, requestID string) (callAnswer, error) {
	value, present, err := client.Call(request.method, request.path+request.query, nil, request.orderedBody(endpoint, requestID))
	return callAnswer{value, present}, err
}

func printEndpoint(endpoint *Endpoint, got callAnswer) int {
	if !got.present {
		WriteStderrLine(malformedResponse)
		return 1
	}
	if endpoint.Output == OutputTerminal {
		return printTerminal(got.value)
	}
	writeJSONLine(got.value)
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
		WriteStderrLine(unexpectedPayload)
		return 1
	}
	for _, note := range notes {
		WriteStderrLine(note)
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
		if member(terminal, "machine") == nil {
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
	request, ok := buildRequest(endpoint, m)
	if !ok {
		return 1
	}
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	if endpoint.Project && !caller.locateProject() {
		return 1
	}
	got, ok := endpointCall(endpoint, request, caller)
	if !ok {
		return 1
	}
	return printEndpoint(endpoint, got)
}

func endpointCall(endpoint *Endpoint, request endpointRequest, caller CallerContext) (callAnswer, bool) {
	switch {
	case endpoint.RequestID:
		return withRequested(caller, func(client *api.Client, _ api.PingResult, requestID string) (callAnswer, error) {
			return send(client, endpoint, request, requestID)
		})
	}
	value, present, err := callAutostart(caller, request.method, request.path+request.query, request.orderedBody(endpoint, ""))
	if err != nil {
		WriteStderrLine(err.Error())
		return callAnswer{}, false
	}
	return callAnswer{value, present}, true
}
