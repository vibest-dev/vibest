package sock

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

func NonEmptyEnv(name string) (string, bool) {
	value := os.Getenv(name)
	return value, value != ""
}

func AgentSessionFromEnv() (string, bool) {
	return NonEmptyEnv("VIBEST_SESSION_ID")
}

func VibestHome() string {
	if value := os.Getenv("VIBEST_HOME"); value != "" {
		return value
	}
	return filepath.Join(os.Getenv("HOME"), ".vibest")
}

func SocketPathIn(home string) string {
	return filepath.Join(home, "vibest.sock")
}

func LogPathIn(home string) string {
	return filepath.Join(home, "vibestd.log")
}

func AppendServerLog(home, line string) {
	file, err := os.OpenFile(LogPathIn(home), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer file.Close()
	if !strings.HasSuffix(line, "\n") {
		line += "\n"
	}
	_, _ = file.WriteString(line)
}

type Header struct {
	Name  string
	Value string
}

type Headers []Header

func (headers *Headers) Set(name, value string) {
	for i := range *headers {
		if strings.EqualFold((*headers)[i].Name, name) {
			(*headers)[i].Value = value
			return
		}
	}
	*headers = append(*headers, Header{name, value})
}

func (headers Headers) Get(name string) (string, bool) {
	for _, header := range headers {
		if strings.EqualFold(header.Name, name) {
			return header.Value, true
		}
	}
	return "", false
}

func EncodeURIComponent(input string) string {
	const hex = "0123456789ABCDEF"
	var out strings.Builder
	for i := 0; i < len(input); i++ {
		b := input[i]
		if isASCIIAlnum(b) || strings.IndexByte("-_.!~*'()", b) >= 0 {
			out.WriteByte(b)
		} else {
			out.WriteByte('%')
			out.WriteByte(hex[b>>4])
			out.WriteByte(hex[b&0x0f])
		}
	}
	return out.String()
}

func isASCIIAlnum(b byte) bool {
	return b >= '0' && b <= '9' || b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z'
}

type VibestHeaders struct {
	Caller           string
	SessionID        string
	ProjectID        string
	Harness          string
	HarnessSessionID string
	Host             string
	HostSessionID    string
	Runtime          string
	Process          string
	Cwd              string
	Machine          string
}

func (v VibestHeaders) ToHeaders() Headers {
	headers := Headers{{"vibest-protocol", Protocol}}
	for _, pair := range [][2]string{
		{"vibest-caller", v.Caller},
		{"vibest-session-id", v.SessionID},
		{"vibest-project-id", v.ProjectID},
		{"vibest-harness", v.Harness},
		{"vibest-harness-session-id", v.HarnessSessionID},
		{"vibest-host", v.Host},
		{"vibest-host-session-id", v.HostSessionID},
		{"vibest-runtime", v.Runtime},
		{"vibest-process", v.Process},
		{"vibest-cwd", v.Cwd},
		{"vibest-machine", v.Machine},
	} {
		if pair[1] != "" {
			headers = append(headers, Header{pair[0], pair[1]})
		}
	}
	return headers
}

func ProtocolNumber() uint32 {
	n, _ := strconv.ParseUint(Protocol, 10, 32)
	return uint32(n)
}
