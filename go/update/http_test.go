package update

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/vibest-dev/vibest/go/internal/testkit"
)

type route struct {
	status      int
	contentType string
	body        []byte
}

func spawnMockServer(t *testing.T, routes map[string]route) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		found, ok := routes[r.URL.Path]
		if !ok {
			found = route{status: 404, contentType: "text/plain", body: []byte("not found")}
		}
		w.Header().Set("Content-Type", found.contentType)
		w.WriteHeader(found.status)
		_, _ = w.Write(found.body)
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func spawnTruncatedBodyServer(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = conn.Read(make([]byte, 1024))
		_, _ = conn.Write([]byte("HTTP/1.1 200 OK\r\nContent-Length: 10000\r\nConnection: close\r\n\r\npartial-bytes"))
	}()
	return "http://" + listener.Addr().String()
}

type tarEntry struct {
	header tar.Header
	body   string
}

func buildTarGz(t *testing.T, entries []tarEntry) []byte {
	t.Helper()
	var out bytes.Buffer
	encoder := gzip.NewWriter(&out)
	writer := tar.NewWriter(encoder)
	for _, entry := range entries {
		header := entry.header
		header.Size = int64(len(entry.body))
		if header.Format == tar.FormatUnknown {
			header.Format = tar.FormatGNU
		}
		if err := writer.WriteHeader(&header); err != nil {
			t.Fatal(err)
		}
		if _, err := writer.Write([]byte(entry.body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if err := encoder.Close(); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func regular(name string, mode int64, body string) tarEntry {
	return tarEntry{header: tar.Header{Name: name, Mode: mode, Typeflag: tar.TypeReg}, body: body}
}

func buildReleaseTarGz(t *testing.T, version string) []byte {
	script := "#!/bin/sh\nif [ \"${1:-}\" = \"--version\" ]; then echo 'vibest v" + version + "'; exit 0; fi\necho 'ok'\n"
	return buildTarGz(t, []tarEntry{
		regular("bin/vibest", 0o755, script),
		regular("libexec/vibestd", 0o755, "#!/bin/sh\necho 'server-"+version+"'\n"),
	})
}

func updateErrorKind(err error) ErrorKind {
	var updateErr *Error
	if errors.As(err, &updateErr) {
		return updateErr.Kind
	}
	return 0
}

func TestEndToEndDownloadVerifyExtractAndInstall(t *testing.T) {
	target := FindTarget("darwin-arm64")
	archive := buildReleaseTarGz(t, "0.2.0")
	archiveSHA := fmt.Sprintf("%x", sha256.Sum256(archive))
	baseURL := spawnMockServer(t, map[string]route{
		"/releases/latest/download/version":                 {200, "text/plain", []byte("0.2.0\n")},
		"/releases/download/v0.2.0/" + target.ArchiveName(): {200, "application/gzip", archive},
		"/releases/download/v0.2.0/SHA256SUMS":              {200, "text/plain", []byte(archiveSHA + "  github/" + target.ArchiveName() + "\n")},
	})
	client := BuildHTTPClient(10 * time.Second)
	config := DefaultReleaseConfig()
	config.ReleasesURL = baseURL + "/releases"

	release, err := ResolveCurlRelease(client, config, Stable, target)
	if err != nil || release.Version != "0.2.0" || !strings.HasSuffix(release.ArchiveURL, "/v0.2.0/"+target.ArchiveName()) {
		t.Fatalf("release = %+v, %v", release, err)
	}

	temp := testkit.TempDir(t)
	archivePath := temp + "/" + release.ArchiveName
	var progress []DownloadProgress
	downloaded, err := DownloadAndVerify(client, release.ArchiveURL, release.ChecksumsURL, release.ArchiveName, archivePath, func(p DownloadProgress) {
		progress = append(progress, p)
	})
	if err != nil {
		t.Fatal(err)
	}
	if downloaded.Bytes != uint64(len(archive)) || downloaded.SHA256 != archiveSHA {
		t.Fatalf("downloaded = %+v", downloaded)
	}
	if len(progress) < 2 || progress[0].DownloadedBytes != 0 || progress[len(progress)-1].DownloadedBytes != uint64(len(archive)) || progress[0].TotalBytes != uint64(len(archive)) {
		t.Fatalf("progress = %+v", progress)
	}

	stageDir := temp + "/stage"
	extracted, err := ExtractTarGz(archivePath, stageDir)
	if err != nil || !slices.Contains(extracted, "bin/vibest") || !slices.Contains(extracted, "libexec/vibestd") {
		t.Fatalf("extracted = %v, %v", extracted, err)
	}
	if version, err := ProbeBinaryVersion([]string{stageDir + "/bin/vibest"}, 5*time.Second); err != nil || version != "0.2.0" {
		t.Fatalf("probe = %q, %v", version, err)
	}

	shareDir, binDir := temp+"/share", temp+"/bin"
	installed, err := InstallVersionedLayout(stageDir, "0.2.0", shareDir, binDir, true)
	if err != nil || installed.Version != "0.2.0" {
		t.Fatalf("installed = %+v, %v", installed, err)
	}
	if readFile(t, shareDir+"/current") != "0.2.0\n" {
		t.Fatal("install records mismatch")
	}
	info, err := os.Stat(installed.VersionDir + "/libexec/vibestd")
	if err != nil || !info.Mode().IsRegular() || info.Mode()&0o111 == 0 {
		t.Fatalf("libexec/vibestd: %v, %v", info, err)
	}
	if link, _ := os.Readlink(binDir + "/vibest"); link != shareDir+"/versions/0.2.0/bin/vibest" {
		t.Fatalf("bin link = %q", link)
	}
}

func TestResolvesAReleaseSourceOnTheFileSystem(t *testing.T) {
	root := testkit.TempDir(t) + "/releases"
	if err := os.MkdirAll(root+"/latest/download", 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(root+"/latest/download/version", []byte("0.5.0\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	config := DefaultReleaseConfig()
	config.ReleasesURL = "file://" + root
	release, err := ResolveCurlRelease(BuildHTTPClient(5*time.Second), config, Stable, FindTarget("linux-x64"))
	if err != nil || release.Version != "0.5.0" {
		t.Fatalf("release = %+v, %v", release, err)
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func exists(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}

func TestRejectsCorruptedChecksumAndRemovesPartialFilesOnError(t *testing.T) {
	target := FindTarget("linux-x64")
	wrongHash := strings.Repeat("0", 64)
	baseURL := spawnMockServer(t, map[string]route{
		"/v0.3.0/" + target.ArchiveName(): {200, "application/gzip", buildReleaseTarGz(t, "0.3.0")},
		"/v0.3.0/SHA256SUMS":              {200, "text/plain", []byte(wrongHash + "  " + target.ArchiveName() + "\n")},
		"/v0.3.0/BROKEN":                  {500, "text/plain", []byte("boom")},
	})
	client := BuildHTTPClient(10 * time.Second)
	temp := testkit.TempDir(t)
	dest := temp + "/" + target.ArchiveName()
	archiveURL := baseURL + "/v0.3.0/" + target.ArchiveName()

	_, err := DownloadAndVerify(client, archiveURL, baseURL+"/v0.3.0/SHA256SUMS", target.ArchiveName(), dest, func(DownloadProgress) {})
	if updateErrorKind(err) != KindChecksumMismatch || !strings.HasPrefix(err.Error(), "checksum mismatch for vibest-linux-x64.tar.gz: expected "+wrongHash+", got ") || exists(dest) {
		t.Fatalf("mismatch: %v", err)
	}

	_, err = DownloadAndVerify(client, archiveURL, baseURL+"/v0.3.0/NO_SHA256SUMS", target.ArchiveName(), dest, func(DownloadProgress) {})
	if updateErrorKind(err) != KindChecksumMissing || err.Error() != "no SHA-256 entry for vibest-linux-x64.tar.gz in "+baseURL+"/v0.3.0/NO_SHA256SUMS" || exists(dest) {
		t.Fatalf("missing: %v", err)
	}

	_, err = DownloadFile(client, baseURL+"/v0.3.0/BROKEN", dest, func(DownloadProgress) {})
	if err == nil || err.Error() != "Could not read "+baseURL+"/v0.3.0/BROKEN: HTTP 500 Internal Server Error" {
		t.Fatalf("status: %v", err)
	}

	truncatedURL := spawnTruncatedBodyServer(t) + "/archive"
	partial := temp + "/truncated.tar.gz"
	_, err = DownloadFile(client, truncatedURL, partial, func(DownloadProgress) {})
	if updateErrorKind(err) != KindHTTP || err.Error() != "Could not read "+truncatedURL+": error decoding response body" || exists(partial) {
		t.Fatalf("truncated: %v", err)
	}

	_, err = DownloadFile(client, "http://127.0.0.1:1/x", partial, func(DownloadProgress) {})
	if err == nil || err.Error() != "Could not read http://127.0.0.1:1/x: error sending request for url (http://127.0.0.1:1/x)" {
		t.Fatalf("unreachable: %v", err)
	}
}

func TestResolvesBetaAtomPinnedURLNpmDistTagsAndRejectsDevCheckout(t *testing.T) {
	target := FindTarget("linux-arm64-musl")
	atom := "<feed>\n" +
		"<entry><link href=\"https://github.com/vibest-dev/vibest/releases/tag/v0.3.0-beta.2\"/></entry>\n" +
		"<entry><link href=\"https://github.com/vibest-dev/vibest/releases/tag/v0.3.0-beta.10\"/></entry>\n" +
		"<entry><link href=\"https://github.com/vibest-dev/vibest/releases/tag/v0.2.0\"/></entry>\n" +
		"</feed>\n"
	baseURL := spawnMockServer(t, map[string]route{
		"/releases.atom":  {200, "application/atom+xml", []byte(atom)},
		"/pinned/version": {200, "text/plain", []byte("0.4.0-beta.1\n")},
		"/bad/version":    {200, "text/plain", []byte("nope\n")},
	})
	client := BuildHTTPClient(10 * time.Second)

	betaConfig := DefaultReleaseConfig()
	betaConfig.ReleasesURL = baseURL + "/releases"
	beta, err := ResolveCurlRelease(client, betaConfig, Beta, target)
	if err != nil || beta.Version != "0.3.0-beta.10" {
		t.Fatalf("beta = %+v, %v", beta, err)
	}

	pinnedConfig := DefaultReleaseConfig()
	pinnedConfig.DownloadURL = baseURL + "/pinned"
	pinned, err := ResolveCurlRelease(client, pinnedConfig, Stable, target)
	if err != nil || pinned.Version != "0.4.0-beta.1" || pinned.ArchiveURL != baseURL+"/pinned/"+target.ArchiveName() || pinned.Channel != Beta {
		t.Fatalf("pinned = %+v, %v", pinned, err)
	}

	pinnedConfig.DownloadURL = baseURL + "/bad/"
	_, err = ResolveCurlRelease(client, pinnedConfig, Stable, target)
	if err == nil || err.Error() != "Not a semver version at "+baseURL+"/bad/version: \"nope\"" {
		t.Fatalf("bad pinned: %v", err)
	}

	stableConfig := DefaultReleaseConfig()
	stableConfig.ReleasesURL = baseURL + "/releases"
	_, err = ResolveCurlRelease(client, stableConfig, Stable, target)
	if err == nil || err.Error() != "Could not read "+baseURL+"/releases/latest/download/version: no vibest release is published there yet" {
		t.Fatalf("stable 404: %v", err)
	}

	_, err = ResolveLatest(client, InstallMethod{Kind: InstallDevCheckout}, Stable, betaConfig, target)
	if updateErrorKind(err) != KindUnsupportedInstallMethod || err.Error() != "This vibest was not installed by npm or install.sh; nothing to install" {
		t.Fatalf("dev checkout: %v", err)
	}
}

func managerScript(absentLatest string) string {
	return "#!/bin/sh\n" +
		"case \"$*\" in\n" +
		"*@vibest/cli@latest*)\n" + absentLatest + "\n" +
		";;\n" +
		"*@vibest/cli@beta*)\n" +
		"printf '%s\\n' '\"0.3.0-beta.10\"'\n" +
		";;\n" +
		"*)\n" +
		"echo \"unexpected $*\" >&2\nexit 2\n" +
		";;\nesac\n"
}

func resolveAt(t *testing.T, real string, channel Channel) (ResolvedRelease, error) {
	t.Helper()
	method := DetectInstallMethod([]string{real}, real)
	config := DefaultReleaseConfig()
	config.Timeout = 5 * time.Second
	return ResolveLatest(BuildHTTPClient(config.Timeout), method, channel, config, FindTarget("linux-x64"))
}

func TestBetaOnlyRegistryForEachManager(t *testing.T) {
	t.Setenv("npm_config_registry", "http://mirror.example/registry")
	cases := []struct {
		name   string
		place  func(dir string) (program, real string)
		absent string
	}{
		{
			name:   "npm 11 prints nothing",
			absent: "exit 0",
			place: func(dir string) (string, string) {
				return filepath.Join(dir, "bin", "npm"), filepath.Join(dir, "lib", "node_modules", "@vibest", "cli", "bin", "vibest")
			},
		},
		{
			name:   "pnpm 12 no matching version",
			absent: "echo \"No matching version found for @vibest/cli@latest\" >&2; exit 1",
			place: func(dir string) (string, string) {
				return filepath.Join(dir, "pnpm"), filepath.Join(dir, "global", "5", ".pnpm", "@vibest+cli@0.1.0", "node_modules", "@vibest", "cli", "bin", "vibest")
			},
		},
		{
			name:   "bun 1.4.5 Dist-tag not found",
			absent: "printf '%s\\n' '{\"error\":\"Dist-tag not found\",\"version\":\"@vibest/cli@latest\"}'; exit 1",
			place: func(dir string) (string, string) {
				return filepath.Join(dir, "bin", "bun"), filepath.Join(dir, "install", "global", "node_modules", "@vibest", "cli", "bin", "vibest")
			},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			dir := t.TempDir()
			program, real := c.place(dir)
			for _, sub := range []string{filepath.Dir(program), filepath.Dir(real)} {
				if err := os.MkdirAll(sub, 0o755); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.WriteFile(program, []byte(managerScript(c.absent)), 0o755); err != nil {
				t.Fatal(err)
			}
			beta, err := resolveAt(t, real, Beta)
			if err != nil || beta.Version() != "0.3.0-beta.10" {
				t.Fatalf("beta = %+v, %v", beta, err)
			}
			stable, err := resolveAt(t, real, Stable)
			if err == nil || !strings.Contains(err.Error(), "No stable vibest release") {
				t.Fatalf("stable = %+v, %v", stable, err)
			}
		})
	}
}

func TestNpm11EmptyExitIsAMissingTag(t *testing.T) {
	if !tagMissing(nil, "", "") {
		t.Fatal("npm 11 prints nothing and exits 0")
	}
}

func TestNpm11NoMatchFoundForVersionIsAMissingTag(t *testing.T) {
	if !tagMissing(errors.New("exit"), "", "No match found for version beta") {
		t.Fatal("npm 11")
	}
}

func TestPnpm12NoMatchingVersionIsAMissingTag(t *testing.T) {
	if !tagMissing(errors.New("exit"), "", "No matching version found for @vibest/cli@beta") {
		t.Fatal("pnpm 12")
	}
}

func TestBun145DistTagNotFoundIsAMissingTag(t *testing.T) {
	out := `{"error":"Dist-tag not found","version":"@vibest/cli@beta"}`
	if !tagMissing(errors.New("exit"), out, "") {
		t.Fatal("bun 1.4.5")
	}
}

func TestBun145LatestOnlyRegistryIsVisibleOnBeta(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin")
	if err := os.Mkdir(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	script := "#!/bin/sh\n" +
		"case \"$*\" in\n" +
		"*@vibest/cli@latest*) printf '%s\\n' '\"0.4.0\"' ;;\n" +
		"*@vibest/cli@beta*) printf '%s\\n' '{\"error\":\"Dist-tag not found\",\"version\":\"@vibest/cli@beta\"}'; exit 1 ;;\n" +
		"*) echo \"unexpected $*\" >&2; exit 2 ;;\n" +
		"esac\n"
	if err := os.WriteFile(filepath.Join(bin, "bun"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	real := filepath.Join(dir, "install", "global", "node_modules", "@vibest", "cli", "bin", "vibest")
	if err := os.MkdirAll(filepath.Dir(real), 0o755); err != nil {
		t.Fatal(err)
	}
	found, err := resolveAt(t, real, Beta)
	if err != nil || found.Version() != "0.4.0" {
		t.Fatalf("beta channel = %+v, %v", found, err)
	}
}

func TestBunViewDoesNotDependOnTheWorkingDirectory(t *testing.T) {
	dir := t.TempDir()
	global := filepath.Join(dir, "install", "global")
	for _, sub := range []string{filepath.Join(dir, "bin"), global} {
		if err := os.MkdirAll(sub, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(global, "package.json"), []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	script := "#!/bin/sh\n" +
		"[ -f package.json ] || { echo \"error: No package.json was found for directory \\\"$PWD\\\"\" >&2; exit 1; }\n" +
		"printf '%s\\n' '\"0.4.0\"'\n"
	if err := os.WriteFile(filepath.Join(dir, "bin", "bun"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Chdir(t.TempDir())
	real := filepath.Join(global, "node_modules", "@vibest", "cli", "bin", "vibest")
	found, err := resolveAt(t, real, Stable)
	if err != nil || found.Version() != "0.4.0" {
		t.Fatalf("stable = %+v, %v", found, err)
	}
}

func TestNpmRegistryFailureIsNotAMissingTag(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin")
	if err := os.Mkdir(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	script := "#!/bin/sh\necho ENOTFOUND registry.example >&2\nexit 1\n"
	if err := os.WriteFile(filepath.Join(bin, "npm"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	real := filepath.Join(dir, "lib", "node_modules", "@vibest", "cli", "bin", "vibest")
	_, err := resolveAt(t, real, Beta)
	if err == nil || !strings.Contains(err.Error(), "ENOTFOUND") || strings.Contains(err.Error(), "No vibest release") {
		t.Fatal(err)
	}
}

func TestNpmBothTagsUsesTheNewer(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin")
	if err := os.Mkdir(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	registryFile := filepath.Join(dir, "registry")
	script := "#!/bin/sh\nprintf '%s' \"$npm_config_registry\" > " + strconv.Quote(registryFile) + "\n" +
		"case \"$*\" in\n" +
		"*@latest*) printf '%s\\n' '\"0.2.0\"' ;;\n" +
		"*@beta*) printf '%s\\n' '\"0.3.0-beta.10\"' ;;\n" +
		"esac\n"
	if err := os.WriteFile(filepath.Join(bin, "npm"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("npm_config_registry", "http://mirror.example/registry")
	real := filepath.Join(dir, "lib", "node_modules", "@vibest", "cli", "bin", "vibest")
	beta, err := resolveAt(t, real, Beta)
	if err != nil || beta.Version() != "0.3.0-beta.10" {
		t.Fatalf("beta = %+v, %v", beta, err)
	}
	stable, err := resolveAt(t, real, Stable)
	if err != nil || stable.Version() != "0.2.0" {
		t.Fatalf("stable = %+v, %v", stable, err)
	}
	got, err := os.ReadFile(registryFile)
	if err != nil || string(got) != "http://mirror.example/registry" {
		t.Fatalf("registry seen by npm = %q, %v", got, err)
	}
}

func TestNoReleaseMessages(t *testing.T) {
	stable := &Error{Kind: KindNoRelease, Channel: Stable, URL: "u"}
	beta := &Error{Kind: KindNoRelease, Channel: Beta, URL: "u", Found: []string{"a", "b"}}
	if stable.Error() != "No stable vibest release yet (u: it names none); the newest beta: vibest upgrade --beta" {
		t.Fatal(stable.Error())
	}
	if beta.Error() != "No vibest release at u (it names a, b)" {
		t.Fatal(beta.Error())
	}
}
