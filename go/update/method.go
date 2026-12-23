package update

import (
	"bytes"
	"context"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/vibest-dev/vibest/go/sock"
)

type ManagerKind int

const (
	ManagerBun ManagerKind = iota + 1
	ManagerPnpm
	ManagerNpm
	ManagerNpmDefault
)

type PackageManager struct {
	Kind   ManagerKind
	Home   string
	Prefix string
}

type InstallKind int

const (
	InstallCurl InstallKind = iota + 1
	InstallNpm
	InstallDevCheckout
)

type InstallMethod struct {
	Kind     InstallKind
	ShareDir string
	Manager  PackageManager
	Binary   string
}

type GlobalBin struct {
	Dir  string
	Ask  bool
	Args []string
	Then string
}

type EnvVar struct {
	Name  string
	Value string
}

type PackageInstall struct {
	Program string
	Args    []string
	Env     []EnvVar
	Dir     string
	Bin     GlobalBin
}

func (p PackageInstall) Shown() string {
	var parts []string
	for _, env := range p.Env {
		if env.Name != "PATH" {
			parts = append(parts, env.Name+"="+ShellQuote(env.Value))
		}
	}
	parts = append(parts, ShellQuote(p.Program))
	for _, arg := range p.Args {
		parts = append(parts, ShellQuote(arg))
	}
	return strings.Join(parts, " ")
}

func ShellQuote(value string) string {
	safe := value != ""
	for i := 0; i < len(value) && safe; i++ {
		safe = isASCIIAlnum(value[i]) || strings.IndexByte("_@%+=:,./-", value[i]) >= 0
	}
	if safe {
		return value
	}
	return "'" + strings.ReplaceAll(value, "'", "'\\''") + "'"
}

func OwnerOf(realPath string) (PackageManager, bool) {
	if home, _, found := strings.Cut(realPath, "/install/global/node_modules/"); found {
		return PackageManager{Kind: ManagerBun, Home: home}, true
	}
	if strings.Contains(realPath, "/.pnpm/") || strings.Contains(realPath, "/pnpm/global/") || strings.Contains(realPath, "/links/@vibest/cli") {
		return PackageManager{Kind: ManagerPnpm}, true
	}
	if index := strings.Index(realPath, "/lib/node_modules/@vibest/"); index > 0 {
		return PackageManager{Kind: ManagerNpm, Prefix: realPath[:index]}, true
	}
	return PackageManager{}, false
}

func DetectInstallMethod(selfArgv []string, realPath string) InstallMethod {
	if len(selfArgv) != 1 {
		return InstallMethod{Kind: InstallDevCheckout}
	}
	self := selfArgv[0]
	candidate := realPath
	if candidate == "" {
		candidate = self
	}
	if isNpmPackagePath(candidate) {
		manager, ok := OwnerOf(candidate)
		if !ok {
			manager = PackageManager{Kind: ManagerNpmDefault}
		}
		return InstallMethod{Kind: InstallNpm, Manager: manager, Binary: candidate}
	}
	if shareDir, ok := extractCurlShareDir(self); ok {
		return InstallMethod{Kind: InstallCurl, ShareDir: shareDir}
	}
	if shareDir, ok := extractCurlShareDir(candidate); ok {
		return InstallMethod{Kind: InstallCurl, ShareDir: shareDir}
	}
	return InstallMethod{Kind: InstallDevCheckout}
}

func InstallCommand(realPath, version string, target *PlatformTarget) PackageInstall {
	return installCommand(realPath, version, target, isFile)
}

func InstallCommandElsewhere(realPath, version string, target *PlatformTarget) PackageInstall {
	return installCommand(realPath, version, target, func(string) bool { return false })
}

func installCommand(realPath, version string, target *PlatformTarget, exists func(string) bool) PackageInstall {
	pkg := "@vibest/cli@" + version
	manager, ok := OwnerOf(realPath)
	if !ok {
		manager.Kind = ManagerNpmDefault
	}
	switch manager.Kind {
	case ManagerBun:
		bin := joinPath(manager.Home, "bin")
		return PackageInstall{
			Program: managerIn(bin, true, "bun", exists),
			Args:    []string{"add", "-g", pkg, "@vibest/cli-" + target.ID + "@" + version},
			Env:     []EnvVar{{Name: "BUN_INSTALL", Value: manager.Home}},
			Dir:     joinPath(manager.Home, "install/global"),
			Bin:     GlobalBin{Dir: bin},
		}
	case ManagerPnpm:
		home, _, found := strings.Cut(realPath, "/global/")
		install := PackageInstall{
			Program: managerIn(home, found, "pnpm", exists),
			Args:    []string{"add", "-g", pkg},
			Bin:     GlobalBin{Ask: true, Args: []string{"bin", "-g"}, Then: ""},
		}
		if found {
			install.Env = pnpmHomeEnv(home)
			install.Dir = home
		}
		return install
	case ManagerNpm:
		bin := joinPath(manager.Prefix, "bin")
		return PackageInstall{
			Program: managerIn(bin, true, "npm", exists),
			Args:    []string{"install", "-g", "--prefix", manager.Prefix, pkg},
			Dir:     manager.Prefix,
			Bin:     GlobalBin{Dir: bin},
		}
	}
	return PackageInstall{
		Program: "npm",
		Args:    []string{"install", "-g", pkg},
		Bin:     GlobalBin{Ask: true, Args: []string{"prefix", "-g"}, Then: "bin"},
	}
}

func DistTagsCommand(realPath, tag string) PackageInstall {
	view := []string{"view", "@vibest/cli@" + tag, "version", "--json"}
	manager, ok := OwnerOf(realPath)
	if !ok {
		return PackageInstall{Program: "npm", Args: view}
	}
	switch manager.Kind {
	case ManagerBun:
		return PackageInstall{
			Program: managerIn(joinPath(manager.Home, "bin"), true, "bun", isFile),
			Args:    append([]string{"pm"}, view...),
			Env:     []EnvVar{{Name: "BUN_INSTALL", Value: manager.Home}},
			Dir:     joinPath(manager.Home, "install/global"),
		}
	case ManagerPnpm:
		home, _, found := strings.Cut(realPath, "/global/")
		install := PackageInstall{Program: managerIn(home, found, "pnpm", isFile), Args: view}
		if found {
			install.Env = pnpmHomeEnv(home)
			install.Dir = home
		}
		return install
	case ManagerNpm:
		return PackageInstall{
			Program: managerIn(joinPath(manager.Prefix, "bin"), true, "npm", isFile),
			Args:    append(append([]string{}, view...), "--prefix", manager.Prefix),
			Dir:     manager.Prefix,
		}
	}
	return PackageInstall{Program: "npm", Args: view}
}

func managerIn(dir string, hasDir bool, name string, exists func(string) bool) string {
	if !hasDir {
		return name
	}
	path := joinPath(dir, name)
	if exists(path) {
		return path
	}
	return name
}

func isFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func pnpmHomeEnv(home string) []EnvVar {
	return []EnvVar{
		{Name: "PNPM_HOME", Value: home},
		{Name: "PATH", Value: home + "/bin:" + home + ":" + os.Getenv("PATH")},
	}
}

func AsRoot(bin, command string) string {
	path := `"$PATH"`
	if bin != "" {
		path = ShellQuote(bin) + ":" + path
	}
	return "sudo env PATH=" + path + " " + command
}

func RemoveCommand(entry PathVibest) string {
	manager, _ := OwnerOf(entry.Real)
	unlink := "rm " + ShellQuote(entry.Link)
	if entry.LinkNeedsRoot {
		unlink = "sudo " + unlink
	}
	uninstall, bin := "", ""
	switch manager.Kind {
	case ManagerBun:
		uninstall, bin = "bun remove -g @vibest/cli", joinPath(manager.Home, "bin")
	case ManagerPnpm:
		return "pnpm remove -g @vibest/cli"
	case ManagerNpm:
		uninstall, bin = "npm uninstall -g --prefix "+ShellQuote(manager.Prefix)+" @vibest/cli", joinPath(manager.Prefix, "bin")
		if entry.PackagesNeedsRoot {
			uninstall = AsRoot(bin, uninstall)
		}
	default:
		return unlink
	}
	if entry.LinkDir == bin {
		return uninstall
	}
	return uninstall + " && " + unlink
}

func ProbeBinaryVersion(argv []string, timeout time.Duration) (string, error) {
	if len(argv) == 0 {
		return "", probeFailed("empty command")
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	args := append(append([]string{}, argv[1:]...), "--version")
	cmd := exec.CommandContext(ctx, argv[0], args...)
	cmd.WaitDelay = time.Second
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return "", probeFailed(spawnErrorText(err))
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	var runErr error
	select {
	case runErr = <-done:
	case <-ctx.Done():
		return "", probeFailed("no answer in " + strconv.FormatInt(int64(timeout/time.Second), 10) + "s")
	}
	var exitErr *exec.ExitError
	if errors.As(runErr, &exitErr) {
		return "", probeFailed(commandFailureDetail(stdout.Bytes(), stderr.Bytes(), exitErr.ExitCode()))
	}
	if runErr != nil {
		return "", probeFailed(sock.OSErrorText(runErr))
	}
	out := lossy(stdout.Bytes())
	if version, ok := ExtractVersionFromOutput(out); ok {
		return version, nil
	}
	preview := []rune(strings.TrimSpace(out))
	if len(preview) > 80 {
		preview = preview[:80]
	}
	return "", probeFailed(debugString(string(preview)))
}

func spawnErrorText(err error) string {
	if errors.Is(err, exec.ErrNotFound) {
		return sock.ErrnoText(syscall.ENOENT)
	}
	if errors.Is(err, fs.ErrPermission) || errors.Is(err, syscall.EISDIR) {
		return sock.ErrnoText(syscall.EACCES)
	}
	return sock.OSErrorText(err)
}

func commandFailureDetail(stdout, stderr []byte, code int) string {
	if text := strings.TrimSpace(lossy(stderr)); text != "" {
		return text
	}
	if text := strings.TrimSpace(lossy(stdout)); text != "" {
		return text
	}
	if code < 0 {
		code = 1
	}
	return "exit " + strconv.Itoa(code)
}

func isNpmPackagePath(path string) bool {
	if strings.Contains(path, "/.pnpm/@vibest+cli") {
		return true
	}
	const marker = "/node_modules/@vibest/cli"
	pos := strings.Index(path, marker)
	if pos < 0 {
		return false
	}
	rest := path[pos+len(marker):]
	return rest == "" || strings.HasPrefix(rest, "-") || strings.HasPrefix(rest, "/")
}

func extractCurlShareDir(path string) (string, bool) {
	withoutBin, found := strings.CutSuffix(path, "/bin/vibest")
	if !found {
		return "", false
	}
	index := strings.LastIndex(withoutBin, "/versions/")
	if index < 0 {
		return "", false
	}
	share, versionSegment := withoutBin[:index], withoutBin[index+len("/versions/"):]
	if share == "" || versionSegment == "" || strings.Contains(versionSegment, "/") {
		return "", false
	}
	return share, true
}
