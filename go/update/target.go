package update

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"runtime"
	"strings"
)

type PlatformOS string

const (
	Darwin PlatformOS = "darwin"
	Linux  PlatformOS = "linux"
)

type PlatformCPU string

const (
	Arm64 PlatformCPU = "arm64"
	X64   PlatformCPU = "x64"
)

type PlatformLibc string

const (
	NoLibc PlatformLibc = ""
	Glibc  PlatformLibc = "glibc"
	Musl   PlatformLibc = "musl"
)

type PlatformTarget struct {
	ID        string
	BunTarget string
	OS        PlatformOS
	CPU       PlatformCPU
	Libc      PlatformLibc
}

func (t PlatformTarget) ArchiveName() string {
	return ArchiveName(t.ID)
}

var PlatformTargets = [6]PlatformTarget{
	{ID: "darwin-arm64", BunTarget: "bun-darwin-arm64", OS: Darwin, CPU: Arm64},
	{ID: "darwin-x64", BunTarget: "bun-darwin-x64", OS: Darwin, CPU: X64},
	{ID: "linux-arm64", BunTarget: "bun-linux-arm64", OS: Linux, CPU: Arm64, Libc: Glibc},
	{ID: "linux-arm64-musl", BunTarget: "bun-linux-arm64-musl", OS: Linux, CPU: Arm64, Libc: Musl},
	{ID: "linux-x64", BunTarget: "bun-linux-x64", OS: Linux, CPU: X64, Libc: Glibc},
	{ID: "linux-x64-musl", BunTarget: "bun-linux-x64-musl", OS: Linux, CPU: X64, Libc: Musl},
}

func FindTarget(id string) *PlatformTarget {
	for i := range PlatformTargets {
		if PlatformTargets[i].ID == id {
			return &PlatformTargets[i]
		}
	}
	return nil
}

func ArchiveName(targetID string) string {
	return "vibest-" + targetID + ".tar.gz"
}

func ResolvePlatformTarget(osName, arch string, rosettaTranslated, isMusl bool) (*PlatformTarget, error) {
	unsupported := &Error{Kind: KindUnsupportedPlatform, OS: osName, Arch: arch}
	var platformOS PlatformOS
	switch osName {
	case "macos", "darwin":
		platformOS = Darwin
	case "linux":
		platformOS = Linux
	default:
		return nil, unsupported
	}
	var cpu PlatformCPU
	switch arch {
	case "aarch64", "arm64":
		cpu = Arm64
	case "x86_64", "x64", "amd64":
		cpu = X64
	default:
		return nil, unsupported
	}
	if platformOS == Darwin && cpu == X64 && rosettaTranslated {
		cpu = Arm64
	}
	id := string(platformOS) + "-" + string(cpu)
	if platformOS == Linux && isMusl {
		id += "-musl"
	}
	target := FindTarget(id)
	if target == nil {
		return nil, unsupported
	}
	return target, nil
}

var BuiltLibc = ""

func DetectPlatformTarget() (*PlatformTarget, error) {
	osName, arch := hostOS(), hostArch()
	rosetta := osName == "macos" && arch == "x86_64" && isRosettaTranslated()
	musl := osName == "linux" && (BuiltLibc == string(Musl) || detectLinuxMusl())
	return ResolvePlatformTarget(osName, arch, rosetta, musl)
}

func hostOS() string {
	if runtime.GOOS == "darwin" {
		return "macos"
	}
	return runtime.GOOS
}

func hostArch() string {
	switch runtime.GOARCH {
	case "amd64":
		return "x86_64"
	case "arm64":
		return "aarch64"
	case "386":
		return "x86"
	case "loong64":
		return "loongarch64"
	case "ppc64", "ppc64le":
		return "powerpc64"
	}
	return runtime.GOARCH
}

func runCommandText(program string, args ...string) string {
	cmd := exec.Command(program, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	var exitErr *exec.ExitError
	if err := cmd.Run(); err != nil && !errors.As(err, &exitErr) {
		return ""
	}
	return strings.TrimSpace(lossy(stdout.Bytes()) + lossy(stderr.Bytes()))
}

func isRosettaTranslated() bool {
	return runCommandText("sysctl", "-n", "sysctl.proc_translated") == "1"
}

func detectLinuxMusl() bool {
	if _, err := os.Stat("/etc/alpine-release"); err == nil {
		return true
	}
	return strings.Contains(strings.ToLower(runCommandText("ldd", "--version")), "musl")
}
