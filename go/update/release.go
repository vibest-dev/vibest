package update

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"time"
	"unicode"

	"github.com/vibest-dev/vibest/go/sock"
)

const (
	DefaultGitHubReleasesURL = "https://github.com/vibest-dev/vibest/releases"
	DefaultNpmRegistryURL    = "https://registry.npmjs.org"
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
	ReleasesURL    string
	DownloadURL    string
	NpmRegistryURL string
	Timeout        time.Duration
}

func DefaultReleaseConfig() ReleaseConfig {
	return ReleaseConfig{
		ReleasesURL:    DefaultGitHubReleasesURL,
		NpmRegistryURL: DefaultNpmRegistryURL,
		Timeout:        DefaultHTTPTimeout,
	}
}

func ReleaseConfigFor(method InstallMethod) ReleaseConfig {
	config := DefaultReleaseConfig()
	if value := RecordedReleases(method); value != "" {
		config.ReleasesURL = value
	}
	if value := os.Getenv("npm_config_registry"); value != "" {
		config.NpmRegistryURL = value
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
	suppressed := os.Getenv("VIBEST_SESSION_ID") != "" || !sock.EnvFlag("VIBEST_UPDATE_CHECK", true)
	return UpdateNoticeMessage(currentVersion, latestVersion, suppressed)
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
			return ReleaseInfo{}, &Error{Kind: KindInvalidVersion, Message: url + " is not a semver version: " + debugString(version)}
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

func ResolveNpmLatest(client *http.Client, registryURL string, channel Channel, timeout time.Duration) (string, error) {
	url := strings.TrimRight(registryURL, "/") + "/-/package/@vibest/cli/dist-tags"
	text, err := fetchText(client, url, timeout)
	if err != nil {
		return "", err
	}
	tags, err := parseDistTags(text)
	if err != nil {
		return "", httpError(url, err.Error())
	}
	var named []string
	if latest, ok := tags["latest"]; ok {
		named = append(named, latest)
	}
	if beta, ok := tags["beta"]; ok && channel == Beta {
		named = append(named, beta)
	}
	return selectNewestOrFail(channel, url, named)
}

type distTagError string

func (e distTagError) Error() string {
	return string(e)
}

func parseDistTags(text string) (map[string]string, error) {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal([]byte(text), &raw); err != nil {
		return nil, err
	}
	if raw == nil {
		return nil, distTagError("invalid type: null, expected a map")
	}
	tags := make(map[string]string, len(raw))
	for name, value := range raw {
		if bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return nil, distTagError("invalid type: null, expected a string")
		}
		var tag string
		if err := json.Unmarshal(value, &tag); err != nil {
			return nil, err
		}
		tags[name] = tag
	}
	return tags, nil
}

func ResolveLatest(client *http.Client, method InstallMethod, channel Channel, config ReleaseConfig, target *PlatformTarget) (ResolvedRelease, error) {
	switch method.Kind {
	case InstallNpm:
		version, err := ResolveNpmLatest(client, config.NpmRegistryURL, channel, config.Timeout)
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
