package update

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unicode"
)

const (
	DefaultGitHubReleasesURL = "https://github.com/vibest-dev/vibest/releases"
	DefaultHTTPTimeout       = 15 * time.Second
)

type Channel int

const (
	Stable Channel = iota
	Beta
)

func (c Channel) String() string {
	if c == Beta {
		return "beta"
	}
	return "stable"
}

type ReleaseConfig struct {
	ReleasesURL string
	DownloadURL string
	Timeout     time.Duration
}

func DefaultReleaseConfig() ReleaseConfig {
	return ReleaseConfig{
		ReleasesURL: DefaultGitHubReleasesURL,
		Timeout:     DefaultHTTPTimeout,
	}
}

func ReleaseConfigFor(method InstallMethod) ReleaseConfig {
	config := DefaultReleaseConfig()
	if value := RecordedReleases(method); value != "" {
		config.ReleasesURL = value
	}
	return config
}

func RecordedReleases(method InstallMethod) string {
	if method.Kind != InstallCurl {
		return ""
	}
	data, err := os.ReadFile(joinPath(method.ShareDir, "releases"))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

type ReleaseInfo struct {
	Version          string
	Tag              string
	Channel          Channel
	ReleasesBaseURL  string
	ArchiveName      string
	ArchiveURL       string
	ChecksumsURL     string
	AssetChecksumURL string
}

func NewReleaseInfo(version string, channel Channel, releasesBaseURL string, target *PlatformTarget) ReleaseInfo {
	base := strings.TrimRight(releasesBaseURL, "/")
	archiveName := target.ArchiveName()
	archiveURL := base + "/" + archiveName
	return ReleaseInfo{
		Version:          version,
		Tag:              "v" + version,
		Channel:          channel,
		ReleasesBaseURL:  base,
		ArchiveName:      archiveName,
		ArchiveURL:       archiveURL,
		ChecksumsURL:     base + "/SHA256SUMS",
		AssetChecksumURL: archiveURL + ".sha256",
	}
}

type ResolvedRelease struct {
	Curl       *ReleaseInfo
	NpmVersion string
}

func (r ResolvedRelease) Version() string {
	if r.Curl != nil {
		return r.Curl.Version
	}
	return r.NpmVersion
}

func ChannelOf(version string) Channel {
	if strings.Contains(version, "-") {
		return Beta
	}
	return Stable
}

func IsSemver(value string) bool {
	_, ok := parseStrictSemver(value)
	return ok
}

func IsStableSemver(value string) bool {
	prerelease, ok := parseStrictSemver(value)
	return ok && prerelease == ""
}

func ExtractFirstSemver(input string) (string, bool) {
	for start := 0; start < len(input); start++ {
		if !isDigit(input[start]) || (start > 0 && isDigit(input[start-1])) {
			continue
		}
		rest := input[start:]
		end := 0
		for end < len(rest) && (isASCIIAlnum(rest[end]) || rest[end] == '.' || rest[end] == '-' || rest[end] == '+') {
			end++
		}
		candidate := strings.TrimRight(rest[:end], ".")
		if IsSemver(candidate) {
			return candidate, true
		}
	}
	return "", false
}

func ExtractVersionFromOutput(output string) (string, bool) {
	fields := strings.Fields(output)
	if len(fields) == 0 {
		return "", false
	}
	stripped := strings.TrimPrefix(fields[len(fields)-1], "v")
	return stripped, IsSemver(stripped)
}

func IsOutdated(installed, latest string) bool {
	if installed == "" || latest == "" {
		return false
	}
	return CompareVersions(installed, latest) < 0
}

func NewestIn(channel Channel, versions []string) (string, bool) {
	best, found := "", false
	for _, candidate := range versions {
		valid := IsSemver(candidate)
		if channel == Stable {
			valid = IsStableSemver(candidate)
		}
		if !valid {
			continue
		}
		if !found || CompareVersions(candidate, best) > 0 {
			best, found = candidate, true
		}
	}
	return best, found
}

func ParseAtomTags(atomXML string) []string {
	const marker = "/releases/tag/v"
	tags := []string{}
	remainder := atomXML
	for {
		pos := strings.Index(remainder, marker)
		if pos < 0 {
			return tags
		}
		after := remainder[pos+len(marker):]
		end := strings.IndexFunc(after, func(r rune) bool {
			return r == '"' || r == '<' || unicode.IsSpace(r)
		})
		if end < 0 {
			end = len(after)
		}
		if end > 0 {
			tags = append(tags, after[:end])
		}
		remainder = after[end:]
	}
}

func UpdateNoticeMessage(currentVersion, latestVersion string, suppressed bool) (string, bool) {
	if suppressed || latestVersion == "" || !IsOutdated(currentVersion, latestVersion) {
		return "", false
	}
	return "vibest " + latestVersion + " is available (current: " + currentVersion + "); upgrade with: vibest upgrade", true
}

func UpdateNoticeFromEnv(currentVersion, latestVersion string) (string, bool) {
	return UpdateNoticeMessage(currentVersion, latestVersion, os.Getenv("VIBEST_SESSION_ID") != "")
}

func ResolveCurlRelease(client *http.Client, config ReleaseConfig, channel Channel, target *PlatformTarget) (ReleaseInfo, error) {
	if config.DownloadURL != "" {
		base := strings.TrimRight(config.DownloadURL, "/")
		url := base + "/version"
		text, err := fetchText(client, url, config.Timeout)
		if err != nil {
			return ReleaseInfo{}, err
		}
		version := strings.TrimSpace(text)
		if !IsSemver(version) {
			return ReleaseInfo{}, &Error{Kind: KindInvalidVersion, Message: "Not a semver version at " + url + ": " + debugString(version)}
		}
		return NewReleaseInfo(version, ChannelOf(version), base, target), nil
	}

	root := strings.TrimRight(config.ReleasesURL, "/")
	var url string
	var versions []string
	if channel == Stable {
		url = root + "/latest/download/version"
		text, err := fetchText(client, url, config.Timeout)
		if err != nil {
			return ReleaseInfo{}, err
		}
		if trimmed := strings.TrimSpace(text); trimmed != "" {
			versions = []string{trimmed}
		}
	} else {
		url = root + ".atom"
		text, err := fetchText(client, url, config.Timeout)
		if err != nil {
			return ReleaseInfo{}, err
		}
		versions = ParseAtomTags(text)
	}

	version, err := selectNewestOrFail(channel, url, versions)
	if err != nil {
		return ReleaseInfo{}, err
	}
	return NewReleaseInfo(version, channel, root+"/download/v"+version, target), nil
}

func tagsFor(channel Channel) []string {
	if channel == Beta {
		return []string{"latest", "beta"}
	}
	return []string{"latest"}
}

func queryTag(realPath, tag string, timeout time.Duration) (string, bool, string, error) {
	command := DistTagsCommand(realPath, tag)
	shown := command.Shown()
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, commandProgram(command), command.Args...)
	cmd.WaitDelay = time.Second
	cmd.Dir = command.Dir
	cmd.Env = os.Environ()
	for _, pair := range command.Env {
		cmd.Env = append(cmd.Env, pair.Name+"="+pair.Value)
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return "", false, shown, &Error{Kind: KindHTTP, URL: shown, Message: "no answer"}
	}
	out, errText := stdout.String(), stderr.String()
	if tagMissing(err, out, errText) {
		return "", true, shown, nil
	}
	if err != nil {
		return "", false, shown, &Error{Kind: KindHTTP, URL: shown, Message: commandDetail(out, errText, err)}
	}
	version, ok := versionFromView(out)
	if !ok {
		return "", true, shown, nil
	}
	return version, false, shown, nil
}

func commandDetail(stdout, stderr string, err error) string {
	if detail := strings.TrimSpace(lossy([]byte(stderr))); detail != "" {
		return detail
	}
	if detail := strings.TrimSpace(lossy([]byte(stdout))); detail != "" {
		return detail
	}
	return err.Error()
}

var missingTagText = []string{
	"no match found for version",
	"no matching version",
	"dist-tag not found",
}

func tagMissing(runErr error, stdout, stderr string) bool {
	if runErr == nil {
		_, ok := versionFromView(stdout)
		return !ok
	}
	text := strings.ToLower(stdout + "\n" + stderr)
	for _, answer := range missingTagText {
		if strings.Contains(text, answer) {
			return true
		}
	}
	return false
}

func versionFromView(stdout string) (string, bool) {
	text := strings.TrimSpace(stdout)
	if text == "" {
		return "", false
	}
	var asString string
	if json.Unmarshal([]byte(text), &asString) == nil && IsSemver(asString) {
		return asString, true
	}
	var asObject map[string]json.RawMessage
	if json.Unmarshal([]byte(text), &asObject) == nil {
		if raw, ok := asObject["version"]; ok {
			var version string
			if json.Unmarshal(raw, &version) == nil && IsSemver(version) {
				return version, true
			}
		}
	}
	if version, ok := ExtractVersionFromOutput(text); ok {
		return version, true
	}
	return "", false
}

func commandProgram(command PackageInstall) string {
	if strings.Contains(command.Program, "/") {
		return command.Program
	}
	for _, pair := range command.Env {
		if pair.Name == "PATH" {
			return lookPathIn(command.Program, pair.Value)
		}
	}
	return command.Program
}

func lookPathIn(program, pathList string) string {
	for _, dir := range filepath.SplitList(pathList) {
		if dir == "" {
			continue
		}
		candidate := joinPath(dir, program)
		info, err := os.Stat(candidate)
		if err == nil && info.Mode().IsRegular() && info.Mode()&0o111 != 0 {
			return candidate
		}
	}
	return program
}

func ResolveLatest(client *http.Client, method InstallMethod, channel Channel, config ReleaseConfig, target *PlatformTarget) (ResolvedRelease, error) {
	switch method.Kind {
	case InstallNpm:
		var named []string
		var shown string
		for _, tag := range tagsFor(channel) {
			version, missing, command, err := queryTag(method.Binary, tag, config.Timeout)
			if shown == "" {
				shown = command
			}
			if err != nil {
				return ResolvedRelease{}, err
			}
			if !missing {
				named = append(named, version)
			}
		}
		version, err := selectNewestOrFail(channel, shown, named)
		if err != nil {
			return ResolvedRelease{}, err
		}
		return ResolvedRelease{NpmVersion: version}, nil
	case InstallCurl:
		info, err := ResolveCurlRelease(client, config, channel, target)
		if err != nil {
			return ResolvedRelease{}, err
		}
		return ResolvedRelease{Curl: &info}, nil
	}
	return ResolvedRelease{}, &Error{Kind: KindUnsupportedInstallMethod}
}

func selectNewestOrFail(channel Channel, url string, versions []string) (string, error) {
	if version, ok := NewestIn(channel, versions); ok {
		return version, nil
	}
	return "", &Error{Kind: KindNoRelease, Channel: channel, URL: url, Found: append([]string(nil), versions...)}
}
