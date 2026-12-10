package sock

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

func NonEmptyEnv(name string) (string, bool) {
	value := os.Getenv(name)
	return value, value != ""
}

func EnvFlag(name string, fallback bool) bool {
	switch os.Getenv(name) {
	case "1":
		return true
	case "0":
		return false
	}
	return fallback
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

func ServerInfoPathIn(home string) string {
	return filepath.Join(home, "vibestd.json")
}

func ReadServerInfo(home string) ([]byte, error) {
	data, err := os.ReadFile(ServerInfoPathIn(home))
	if errors.Is(err, fs.ErrNotExist) {
		return os.ReadFile(filepath.Join(home, "vibestd.pid"))
	}
	return data, err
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
	SessionID      string
	Process        string
	ProjectID      string
	Harness        string
	HarnessSession string
	App            string
	AppSession     string
	Directory      string
	Machine        string
	UserAgent      string
}

func (v VibestHeaders) ToHeaders() Headers {
	headers := Headers{{HeaderProtocol, Protocol}}
	for _, pair := range [][2]string{
		{HeaderSessionId, SessionValue(v.SessionID, v.Process)},
		{HeaderProjectId, v.ProjectID},
		{HeaderHarness, ItemValue(v.Harness, v.HarnessSession)},
		{HeaderApp, ItemValue(v.App, v.AppSession)},
		{HeaderDirectory, v.Directory},
		{HeaderMachine, v.Machine},
		{HeaderUserAgent, v.UserAgent},
	} {
		if pair[1] != "" {
			headers = append(headers, Header{pair[0], pair[1]})
		}
	}
	return headers
}

func SessionValue(sessionID, process string) string {
	if sessionID == "" {
		return ""
	}
	if n, err := strconv.ParseUint(process, 10, 63); err == nil && strings.Trim(process, "0123456789") == "" {
		return sessionID + ";process=" + strconv.FormatUint(n, 10)
	}
	return sessionID
}

func ItemValue(token, session string) string {
	if !isToken(token) {
		return ""
	}
	if session == "" || strings.IndexFunc(session, func(r rune) bool { return r < 0x20 || r > 0x7e }) >= 0 {
		return token
	}
	return token + ";session=\"" + strings.NewReplacer("\\", "\\\\", "\"", "\\\"").Replace(session) + "\""
}

func isToken(value string) bool {
	for i := 0; i < len(value); i++ {
		b := value[i]
		letter := b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z'
		if i == 0 && !letter && b != '*' || i > 0 && !letter && !(b >= '0' && b <= '9') && !strings.ContainsRune("!#$%&'*+-.^_`|~:/", rune(b)) {
			return false
		}
	}
	return value != ""
}

func ProtocolNumber() uint32 {
	n, _ := strconv.ParseUint(Protocol, 10, 32)
	return uint32(n)
}
