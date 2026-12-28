package cli

import (
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

const clearLine = "\r\x1b[2K"

func reinstallLine(version string) string {
	line := "curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v" + version + "/install.sh | sh"
	if update.ChannelOf(version) == update.Beta {
		return line + " -s -- --beta"
	}
	return line
}

func upgradeCommand() *Command {
	return &Command{
		Name:      "upgrade",
		About:     "Upgrade vibest the way it was installed",
		LongAbout: "Upgrade vibest the way it was installed. install.sh takes a GitHub release; the package manager that installed it (npm, pnpm or bun) installs that exact version from the registry it is configured to use. Then replaces the running vibestd, unless it already runs that version, and asks whether to restart the running agents, keeping their conversations: a working agent is interrupted and told to continue, an idle one reopens. Run by an agent session, only the agents of its project. A stable install upgrades to the newest stable release; a beta install upgrades to the newest release of either channel",
		Args: []*Arg{
			{ID: "beta", Long: "beta", Help: "Upgrade to the newest release, beta or stable", Action: SetTrue, Conflicts: []string{"stable"}},
			{ID: "stable", Long: "stable", Help: "Upgrade to the newest stable release only", Action: SetTrue},
			{ID: "agents", Long: "agents", Help: "Once vibestd is replaced, restart the running agents without asking. Does nothing when vibestd already runs that version", Action: SetTrue},
			{ID: "yes", Long: "yes", Help: "Skip every question; the same as --agents here. For a shell with no terminal", Action: SetTrue},
			{ID: "restart_agents_after", Long: "restart-agents-after", ValueName: "restart-agents-after", Hide: true, Validate: integerValue},
			{ID: "installed_version", Long: "installed-version", ValueName: "installed-version", Hide: true},
			{ID: "to", Long: "to", ValueName: "to", Hide: true},
			{ID: "print_latest", Long: "print-latest", Action: SetTrue, Hide: true},
		},
		Run:    upgradeRun,
		Prints: "plain text: each step of the upgrade",
	}
}

type upgradeRequest struct {
	beta, stable, yes bool
	restartAfter      bool
	afterPid          uint32
	installed, to     string
}

func upgradeRun(m *Matches) int {
	if err := leaveCallerDirectory(); err != nil {
		return exitWith(err)
	}
	if m.Flag("print_latest") {
		return exitWith(printLatest())
	}
	installed, _ := m.Value("installed_version")
	to, _ := m.Value("to")
	request := upgradeRequest{beta: m.Flag("beta"), stable: m.Flag("stable"), yes: m.Flag("yes") || m.Flag("agents"), installed: installed, to: to}
	if pid, ok := m.Int("restart_agents_after"); ok {
		if pid < 0 || pid > math.MaxUint32 {
			return usageFailure("Error: invalid --restart-agents-after")
		}
		request.restartAfter, request.afterPid = true, uint32(pid)
	}
	return exitWith(runUpgrade(request))
}

func leaveCallerDirectory() error {
	home := homes.Vibest
	err := os.MkdirAll(home, 0o777)
	if err == nil {
		err = os.Chdir(home)
	}
	if err != nil {
		return errors.New("UpgradeFailed: Could not enter " + home + ": " + sock.OSErrorText(err))
	}
	return nil
}

type serverPlanAction int

const (
	planNone serverPlanAction = iota
	planKeep
	planReplace
)

func serverPlan(ping *api.PingResult, targetVersion string, targetCommand []string) serverPlanAction {
	if ping == nil {
		return planNone
	}
	if protocol, ok := pingProtocol(*ping); ok && protocol == sock.ProtocolNumber() && ping.Version == targetVersion && sameCommand(ping.Command, targetCommand) {
		return planKeep
	}
	return planReplace
}

func runUpgrade(request upgradeRequest) error {
	if request.beta && request.stable {
		return errors.New("InvalidInput: Pass one of --beta and --stable; they choose opposite channels")
	}
	if request.to != "" && !update.IsSemver(request.to) {
		return errors.New("UpgradeFailed: " + strconv.Quote(request.to) + " is not a vibest version")
	}
	if request.restartAfter {
		return restartAgents(request.yes, request.afterPid)
	}
	home := homes.Vibest
	progress := newProgressLine()
	defer progress.clear()
	lock, waited, err := takeUpgradeLock(home, progress)
	if err != nil {
		return err
	}
	defer lock.Close()
	selfCmd, err := selfCommand()
	if err != nil {
		return err
	}
	handedOver := request.installed != ""
	if handedOver && request.installed != Version {
		return errors.New("UpgradeFailed: Installed vibest " + request.installed + ", but the vibest it links (" + strings.Join(selfCmd, " ") + ") is " + Version + ", so it went somewhere else. Nothing else was changed: vibestd was not touched")
	}
	selfExe := selfCmd[0]
	method := update.DetectInstallMethod(selfCmd, selfExe)
	if waited {
		if entry, ok := installedVibest(method, selfExe); ok {
			_ = lock.Close()
			progress.clear()
			err := execProgram(entry, append([]string{entry}, os.Args[1:]...), os.Environ())
			return errors.New("UpgradeFailed: The other vibest upgrade ended, but " + entry + " could not be started (" + sock.OSErrorText(err) + "); run vibest upgrade again")
		}
	}
	socket := sock.SocketPathIn(home)
	client := api.Unix(socket)
	target := serverTarget{version: Version, command: selfCmd}
	var back *rollback
	channel := update.ChannelOf(Version)
	if request.beta {
		channel = update.Beta
	} else if request.stable {
		channel = update.Stable
	}
	switch {
	case handedOver:
	case method.Kind == update.InstallDevCheckout && request.to != "":
		return errors.New("UpgradeFailed: This vibest (" + strings.Join(selfCmd, " ") + ") was not installed by npm or install.sh, so another environment cannot upgrade it; upgrade it on this machine the way it was installed")
	case method.Kind == update.InstallDevCheckout:
		WriteStdoutLine("This vibest (" + strings.Join(selfCmd, " ") + ") was not installed by npm or install.sh; nothing to install.")
	case method.Kind == update.InstallNpm:
		platform, err := detectedPlatform()
		if err != nil {
			return err
		}
		handover, err := installWithPackageManager(method, platform, selfExe, channel, request.to, client, progress)
		if err != nil {
			return err
		}
		if handover != nil {
			_ = lock.Close()
			progress.clear()
			return handOver(*handover, request.yes)
		}
	case method.Kind == update.InstallCurl:
		platform, err := detectedPlatform()
		if err != nil {
			return err
		}
		installed, installedBack, err := installCurl(method, platform, method.ShareDir, selfCmd, channel, request.to, client, progress)
		if err != nil {
			return err
		}
		if installed != nil {
			target, back = *installed, installedBack
		}
	}
	for _, finding := range update.ExtraVibests() {
		if finding.Mark == update.MarkProblem {
			progress.say("Warning: " + finding.Text + "; remove it with: " + finding.Fix)
		}
	}
	var running *api.PingResult
	if ping, err := client.Ping(); err != nil {
		if older := olderThanFloor(socket, err); older != nil {
			return older
		}
	} else {
		running = &ping
	}
	switch serverPlan(running, target.version, target.command) {
	case planNone, planKeep:
		return nil
	case planReplace:
		progress.clear()
		replacing := lockReplacement(home)
		defer replacing.Close()
		if failed := replaceServer(target, selfCmd, false); failed != nil {
			return replaceFailedError(target, failed, back, running, home)
		}
		_ = replacing.Close()
		WriteStdoutLine("Replaced vibestd.")
	}
	serving, servingErr := client.Ping()
	progress.clear()
	if target.version != Version && servingErr == nil && serving.Version == target.version {
		childArgv := append(slices.Clone(target.command), "upgrade", "--restart-agents-after", strconv.Itoa(os.Getpid()))
		if request.yes {
			childArgv = append(childArgv, "--yes")
		}
		if err := runInherit(childArgv); err != nil {
			return errors.New("UpgradeFailed: The new vibest could not restart the agents: " + err.Error() + ". Installed vibest " + target.version + ", and vibestd runs it; to restart the agents, run vibest server restart")
		}
		return nil
	}
	return restartAgents(request.yes, uint32(os.Getpid()))
}

func replaceFailedError(target serverTarget, failed *replaceFailed, back *rollback, running *api.PingResult, home string) error {
	head := "UpgradeFailed: Moving to vibest " + target.version + ": " + leftMessage(failed.outcome) + ". " + failed.message
	switch {
	case back != nil && failed.outcome == outcomeNotStarted:
		return errors.New(head + ". " + back.undo(running, home))
	case back != nil:
		return errors.New(head + ". To go back to vibest " + Version + " instead: " + back.byHand())
	}
	return errors.New(head + ". See " + home + "/vibestd.log and vibest server status; to start vibestd: vibest server start")
}

func detectedPlatform() (*update.PlatformTarget, error) {
	platform, err := update.DetectPlatformTarget()
	if err != nil {
		return nil, errors.New("UpgradeFailed: " + err.Error())
	}
	return platform, nil
}

func latestRelease(method update.InstallMethod, platform *update.PlatformTarget, channel update.Channel, to string) (update.ResolvedRelease, error) {
	config := update.ReleaseConfigFor(method)
	if to != "" && method.Kind == update.InstallNpm {
		return update.ResolvedRelease{NpmVersion: to}, nil
	}
	if to != "" {
		info := update.NewReleaseInfo(to, update.ChannelOf(to), strings.TrimRight(config.ReleasesURL, "/")+"/download/v"+to, platform)
		return update.ResolvedRelease{Curl: &info}, nil
	}
	found, err := update.ResolveLatest(update.BuildHTTPClient(config.Timeout), method, channel, config, platform)
	if err != nil {
		return update.ResolvedRelease{}, errors.New("UpgradeFailed: " + err.Error())
	}
	return found, nil
}

func printLatest() error {
	selfCmd, err := selfCommand()
	if err != nil {
		return err
	}
	method := update.DetectInstallMethod(selfCmd, selfCmd[0])
	if method.Kind == update.InstallDevCheckout {
		return nil
	}
	platform, err := detectedPlatform()
	if err != nil {
		return err
	}
	found, err := latestRelease(method, platform, update.ChannelOf(Version), "")
	if err != nil {
		return err
	}
	WriteStdoutLine(found.Version())
	return nil
}

func newerRelease(method update.InstallMethod, platform *update.PlatformTarget, channel update.Channel, to string, progress *progressLine) (*update.ResolvedRelease, error) {
	progress.stage("Checking for a newer vibest…")
	found, err := latestRelease(method, platform, channel, to)
	if err != nil {
		return nil, err
	}
	latest := found.Version()
	if update.CompareVersions(Version, latest) < 0 {
		return &found, nil
	}
	detail := ""
	if latest != Version {
		label := "release"
		if channel == update.Stable {
			label = "stable release"
		}
		detail = " (the newest " + label + " is " + latest + ")"
	}
	progress.say("Already up to date: vibest " + Version + detail)
	return nil, nil
}

type handover struct {
	entry   string
	version string
}

func keptServer(client *api.Client) string {
	if info, err := client.Ping(); err == nil {
		return described(info) + " was not stopped and keeps working"
	}
	return "no vibestd was running, and none was started"
}

func installWithPackageManager(method update.InstallMethod, platform *update.PlatformTarget, selfExe string, channel update.Channel, to string, client *api.Client, progress *progressLine) (*handover, error) {
	found, err := newerRelease(method, platform, channel, to, progress)
	if err != nil || found == nil {
		return nil, err
	}
	latest := found.Version()
	install := update.InstallCommand(selfExe, latest, platform)
	shown := install.Shown()
	progress.stage("Installing vibest " + latest + ": " + shown + "…")
	entry := ""
	if _, err = runCaptured(install, install.Args); err != nil {
		err = errors.New("failed:\n" + err.Error() + "\n")
	} else {
		entry, err = installedEntry(install)
	}
	if err == nil {
		if linked := probeVersionDisplay([]string{entry}); linked != latest {
			return nil, errors.New("UpgradeFailed: The command " + shown + " finished, but the vibest it links (" + entry + ") reports " + linked + ", so it installed vibest " + latest + " somewhere else. Nothing else was changed: vibestd was not touched")
		}
		progress.say("Installed vibest " + latest + " (was " + Version + ")")
		return &handover{entry: entry, version: latest}, nil
	}
	reason := err.Error()
	kept := keptServer(client)
	now := probeVersionDisplay([]string{selfExe})
	return nil, errors.New("UpgradeFailed: The command " + shown + " " + reason + ". The vibest at " + selfExe + " reports " + now + ", and " + kept + "." + permissionFix(install, reason) + " Once that is fixed, run vibest upgrade again")
}

func permissionFix(install update.PackageInstall, output string) string {
	lower := sock.LowerASCII(output)
	if strings.Contains(lower, "eacces") || strings.Contains(lower, "permission denied") {
		return " It may not write there as you; install it as root with: " + update.AsRoot(install.Bin.Dir, install.Shown()) + ", then run vibest upgrade to move vibestd and the agents onto it."
	}
	return ""
}

func installCurl(method update.InstallMethod, platform *update.PlatformTarget, shareDir string, selfCmd []string, channel update.Channel, to string, client *api.Client, progress *progressLine) (*serverTarget, *rollback, error) {
	found, err := newerRelease(method, platform, channel, to, progress)
	if err != nil || found == nil || found.Curl == nil {
		return nil, nil, err
	}
	info := found.Curl
	latest := info.Version
	httpClient := update.BuildHTTPClient(update.DefaultHTTPTimeout)
	binDir := curlBinDir(shareDir)
	versionsDir := joinPath(shareDir, "versions")
	notWritable := func(dir, fix string, err error) error {
		return errors.New("UpgradeFailed: Found vibest " + latest + ", but " + dir + " is not writable by you (" + sock.OSErrorText(err) + "), so vibest cannot install it there. Fix it with: " + fix + ", then run vibest upgrade again; or install vibest again where you can write: " + reinstallLine(latest) + ". Nothing was installed")
	}
	versionsOwner := shareDir
	if _, err := os.Stat(versionsDir); err == nil {
		versionsOwner = versionsDir
	}
	tempDir, err := createTempUpgradeDir(versionsDir)
	if err != nil {
		return nil, nil, notWritable(versionsDir, makeWritable(versionsOwner, true), err)
	}
	defer os.RemoveAll(tempDir)
	if err := checkWritable(binDir); err != nil {
		return nil, nil, notWritable(binDir, makeWritable(binDir, false), err)
	}
	stageDir := joinPath(tempDir, "stage")
	progress.stage("Downloading vibest " + latest + "…")
	archivePath := joinPath(tempDir, info.ArchiveName)
	lastPercent, reported := uint64(0), false
	report := func(state update.DownloadProgress) {
		if state.TotalBytes == 0 {
			return
		}
		percent := state.DownloadedBytes * 100 / state.TotalBytes
		if !reported || lastPercent != percent {
			lastPercent, reported = percent, true
			progress.detail(fmt.Sprintf("Downloading vibest %s… %d%% of %s", latest, percent, update.FormatMegabytes(state.TotalBytes)))
		}
	}
	_, err = update.DownloadAndVerify(httpClient, info.ArchiveURL, info.ChecksumsURL, info.ArchiveName, archivePath, report)
	if err == nil {
		_, err = update.ExtractTarGz(archivePath, stageDir)
	}
	reason := ""
	if err != nil {
		var updateErr *update.Error
		if errors.As(err, &updateErr) && updateErr.Kind == update.KindChecksumMissing {
			reason = updateErr.URL + " lists no SHA-256 for " + updateErr.Asset + ", so it cannot be checked"
		} else {
			reason = "it could not be fetched (" + err.Error() + ")"
		}
	}
	if reason == "" {
		progress.stage("Verifying vibest " + latest + "…")
		if version := probeVersionDisplay([]string{joinPath(stageDir, "bin/vibest")}); version != latest {
			reason = "the vibest fetched reports " + version + ", not " + latest
		} else {
			reason = update.ServerStartFailure(joinPath(stageDir, "libexec/vibestd"), *platform, versionProbeTimeout)
		}
	}
	if reason != "" {
		return nil, nil, errors.New("UpgradeFailed: The new vibest " + latest + " cannot take over: " + reason + ". Nothing was installed: vibest " + Version + " stays, and " + keptServer(client) + ". Once that is fixed, run vibest upgrade again")
	}
	progress.stage("Installing vibest " + latest + "…")
	layout, err := update.InstallVersionedLayout(stageDir, latest, shareDir, binDir, false)
	if err != nil {
		return nil, nil, errors.New("UpgradeFailed: Installing vibest " + latest + " failed (" + err.Error() + "); vibestd not touched")
	}
	if processes, err := update.Processes(); err == nil {
		update.PruneVersions(versionsDir, []string{latest, layout.PreviousVersion, Version}, processes)
	}
	progress.say("Installed vibest " + latest + " (was " + Version + ")")
	target := &serverTarget{version: latest, command: []string{joinPath(joinPath(joinPath(joinPath(shareDir, "versions"), latest), "bin"), "vibest")}}
	return target, &rollback{shareDir: shareDir, binDir: binDir, previousBin: selfCmd[0]}, nil
}

func installedEntry(install update.PackageInstall) (string, error) {
	dir := install.Bin.Dir
	if install.Bin.Ask {
		answer, err := runCaptured(install, install.Bin.Args)
		if err != nil {
			return "", errors.New(install.Program + " " + strings.Join(install.Bin.Args, " ") + " did not say where it links vibest (" + err.Error() + ")")
		}
		dir = joinPath(strings.TrimSpace(answer), install.Bin.Then)
	}
	return joinPath(dir, "vibest"), nil
}

func installedVibest(method update.InstallMethod, selfExe string) (string, bool) {
	switch method.Kind {
	case update.InstallCurl:
		return joinPath(curlBinDir(method.ShareDir), "vibest"), true
	case update.InstallNpm:
		platform, err := update.DetectPlatformTarget()
		if err != nil {
			return "", false
		}
		entry, err := installedEntry(update.InstallCommand(selfExe, Version, platform))
		return entry, err == nil
	}
	return "", false
}

func handOver(h handover, yes bool) error {
	argv := []string{h.entry, "upgrade", "--installed-version", h.version}
	if yes {
		argv = append(argv, "--yes")
	}
	err := execProgram(h.entry, argv, os.Environ())
	return errors.New("UpgradeFailed: The new vibest is installed, but " + h.entry + " could not be started (" + sock.OSErrorText(err) + "); run vibest upgrade again to move vibestd and the agents onto it")
}

func execProgram(program string, argv, env []string) error {
	path := program
	if !strings.Contains(program, "/") {
		path = lookPathInList(program, os.Getenv("PATH"))
	}
	return syscall.Exec(path, argv, env)
}

func lookPathInList(program, pathList string) string {
	for _, dir := range filepath.SplitList(pathList) {
		candidate := joinPath(dir, program)
		if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() && info.Mode()&0o111 != 0 {
			return candidate
		}
	}
	return program
}

type rollback struct {
	shareDir    string
	binDir      string
	previousBin string
}

func (r *rollback) link() string {
	return joinPath(r.binDir, "vibest")
}

func (r *rollback) byHand() string {
	return "ln -sfn " + update.ShellQuote(r.previousBin) + " " + update.ShellQuote(r.link())
}

func (r *rollback) undo(old *api.PingResult, home string) string {
	link := r.link()
	if err := update.LinkVersion(r.shareDir, r.binDir, r.previousBin, Version); err != nil {
		return "Rolling back failed: " + link + " could not link to vibest " + Version + " again (" + err.Error() + "). To go back by hand: " + r.byHand() + ", then vibest server start"
	}
	if old == nil || old.Command == nil {
		return "Rolled back: " + link + " links to vibest " + Version + " again. Start vibestd with: vibest server start"
	}
	options, err := serverOptionsForTarget(home, old.Command, []string{r.previousBin})
	var ping api.PingResult
	if err == nil {
		ping, err = api.EnsureServer(options)
	}
	if err != nil {
		return "Rolled back: " + link + " links to vibest " + Version + " again, but the old vibestd did not start either (" + err.Error() + "). Start it with: vibest server start"
	}
	return "Rolled back: " + link + " links to vibest " + Version + " again, and " + described(ping) + " runs again"
}

func joinPath(base, name string) string {
	switch {
	case strings.HasPrefix(name, "/"), base == "":
		return name
	case strings.HasSuffix(base, "/"):
		return base + name
	}
	return base + "/" + name
}

type progressLine struct {
	terminal bool
	shown    bool
}

func newProgressLine() *progressLine {
	return &progressLine{terminal: isTerminal(os.Stdout.Fd())}
}

func (p *progressLine) live(text string) {
	p.shown = true
	WriteStdout(clearLine + text)
}

func (p *progressLine) clear() {
	if p.shown {
		p.shown = false
		WriteStdout(clearLine)
	}
}

func (p *progressLine) stage(text string) {
	if p.terminal {
		p.live(text)
	} else {
		WriteStdoutLine(text)
	}
}

func (p *progressLine) detail(text string) {
	if p.terminal {
		p.live(text)
	}
}

func (p *progressLine) say(text string) {
	p.clear()
	WriteStdoutLine(text)
}

func createTempUpgradeDir(parent string) (string, error) {
	if err := os.MkdirAll(parent, 0o777); err != nil {
		return "", err
	}
	dir := joinPath(parent, fmt.Sprintf(".download.%d-%d", os.Getpid(), time.Now().UnixNano()))
	if err := os.Mkdir(dir, 0o777); err != nil {
		return "", err
	}
	return dir, nil
}

func checkWritable(dir string) error {
	if err := os.MkdirAll(dir, 0o777); err != nil {
		return err
	}
	probe := joinPath(dir, fmt.Sprintf(".vibest.probe.%d", os.Getpid()))
	file, err := os.OpenFile(probe, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o666)
	if err != nil {
		return err
	}
	_ = file.Close()
	return os.Remove(probe)
}

func makeWritable(dir string, withContents bool) string {
	quoted := update.ShellQuote(dir)
	recursive := ""
	if withContents {
		recursive = " -R"
	}
	info, err := os.Stat(dir)
	if err != nil {
		return "sudo mkdir -p " + quoted + " && sudo chown \"$(id -un)\" " + quoted
	}
	if stat, ok := info.Sys().(*syscall.Stat_t); ok && stat.Uid == uint32(os.Geteuid()) {
		return "chmod" + recursive + " u+w " + quoted
	}
	return "sudo chown" + recursive + " \"$(id -un)\" " + quoted
}

func curlBinDir(shareDir string) string {
	return filepath.Join(filepath.Dir(filepath.Dir(shareDir)), "bin")
}

func childSpawnFailure(err error) string {
	if errors.Is(err, exec.ErrNotFound) {
		return sock.ErrnoText(syscall.ENOENT)
	}
	return sock.OSErrorText(err)
}

func childExitCode(err *exec.ExitError) int {
	if code := err.ExitCode(); code >= 0 {
		return code
	}
	return 1
}

func runInherit(argv []string) error {
	if len(argv) == 0 {
		return errors.New("empty command")
	}
	command := exec.Command(argv[0], argv[1:]...)
	command.Stdin, command.Stdout, command.Stderr = os.Stdin, os.Stdout, os.Stderr
	err := command.Run()
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		return fmt.Errorf("%s exited with %d", strings.Join(argv, " "), childExitCode(exitErr))
	}
	if err != nil {
		return errors.New(strings.Join(argv, " ") + ": " + childSpawnFailure(err))
	}
	return nil
}

func runCaptured(install update.PackageInstall, args []string) (string, error) {
	program := install.Program
	path := program
	environ := os.Environ()
	for _, pair := range install.Env {
		environ = append(environ, pair.Name+"="+pair.Value)
		if pair.Name == "PATH" && !strings.Contains(program, "/") {
			path = lookPathInList(program, pair.Value)
		}
	}
	command := exec.Command(path, args...)
	command.Args[0] = program
	command.Dir = install.Dir
	command.Env = environ
	var stdout, stderr strings.Builder
	command.Stdout, command.Stderr = &stdout, &stderr
	err := command.Run()
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		text := sock.LossyUTF8([]byte(stdout.String())) + sock.LossyUTF8([]byte(stderr.String()))
		return "", fmt.Errorf("%s\n(exit %d)", strings.TrimRightFunc(text, unicode.IsSpace), childExitCode(exitErr))
	}
	if err != nil {
		return "", errors.New(program + ": " + childSpawnFailure(err))
	}
	return sock.LossyUTF8([]byte(stdout.String())), nil
}

func replaceLockPath(home string) string {
	return joinPath(home, "replace.lock")
}

func lockReplacement(home string) *os.File {
	file, err := os.Create(replaceLockPath(home))
	if err != nil {
		return nil
	}
	_ = flockRetry(file, syscall.LOCK_EX)
	return file
}

func awaitReplacement(home string, client *api.Client) {
	file, err := os.Open(replaceLockPath(home))
	if err != nil {
		return
	}
	defer file.Close()
	for flockRetry(file, syscall.LOCK_SH|syscall.LOCK_NB) == syscall.EWOULDBLOCK {
		if _, err := client.Ping(); err == nil {
			return
		}
		time.Sleep(api.ServerPollInterval)
	}
}

func takeUpgradeLock(home string, progress *progressLine) (*os.File, bool, error) {
	path := joinPath(home, "update.lock")
	failed := func(err error) error {
		return errors.New("UpgradeFailed: Could not lock " + path + ": " + sock.OSErrorText(err))
	}
	if err := os.MkdirAll(home, 0o777); err != nil {
		return nil, false, failed(err)
	}
	file, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0o666)
	if err != nil {
		return nil, false, failed(err)
	}
	waited, err := lockFile(file, progress)
	if err == nil {
		err = recordHolder(file)
	}
	if err != nil {
		_ = file.Close()
		return nil, false, failed(err)
	}
	return file, waited, nil
}

func flockRetry(file *os.File, how int) error {
	for {
		err := syscall.Flock(int(file.Fd()), how)
		if err != syscall.EINTR {
			return err
		}
	}
}

func lockFile(file *os.File, progress *progressLine) (bool, error) {
	err := flockRetry(file, syscall.LOCK_EX|syscall.LOCK_NB)
	if err == nil {
		return false, nil
	}
	if err != syscall.EWOULDBLOCK {
		return false, err
	}
	data, _ := io.ReadAll(file)
	holder := ""
	if utf8.Valid(data) {
		holder = strings.TrimSpace(string(data))
	}
	if holder == "" {
		holder = "unknown"
	}
	progress.stage("Waiting for another vibest upgrade (pid " + holder + ") to finish…")
	return true, flockRetry(file, syscall.LOCK_EX)
}

func recordHolder(file *os.File) error {
	if err := file.Truncate(0); err != nil {
		return err
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return err
	}
	_, err := file.WriteString(strconv.Itoa(os.Getpid()))
	return err
}
