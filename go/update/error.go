package update

import (
	"fmt"
	"strings"

	"github.com/vibest-dev/vibest/go/sock"
)

type ErrorKind int

const (
	KindUnsupportedPlatform ErrorKind = iota + 1
	KindUnsupportedInstallMethod
	KindInvalidVersion
	KindNoRelease
	KindHTTP
	KindChecksumMismatch
	KindChecksumMissing
	KindInvalidChecksumFormat
	KindUnsafeArchivePath
	KindArchive
	KindProbeFailed
	KindVerificationFailed
	KindReplaceFailed
	KindIO
)

type Error struct {
	Kind       ErrorKind
	OS         string
	Arch       string
	Message    string
	Channel    Channel
	URL        string
	Found      []string
	Asset      string
	Expected   string
	Actual     string
	Path       string
	RolledBack bool
	Err        error
}

func (e *Error) Error() string {
	switch e.Kind {
	case KindUnsupportedPlatform:
		return "no vibest build for " + e.OS + " " + e.Arch
	case KindUnsupportedInstallMethod:
		return "this vibest was not installed by npm or install.sh; nothing to install"
	case KindInvalidVersion, KindProbeFailed:
		return e.Message
	case KindNoRelease:
		return e.noReleaseText()
	case KindHTTP:
		return "could not read " + e.URL + ": " + e.Message
	case KindChecksumMismatch:
		return fmt.Sprintf("checksum mismatch for %s: expected %s, got %s", e.Asset, e.Expected, e.Actual)
	case KindChecksumMissing:
		return "no SHA-256 entry for " + e.Asset + " in " + e.URL
	case KindInvalidChecksumFormat:
		return "invalid SHA-256 checksum format: " + e.Message
	case KindUnsafeArchivePath:
		return "refusing unsafe archive entry path: " + e.Path
	case KindArchive:
		return "archive extraction failed: " + e.Message
	case KindVerificationFailed:
		return "the downloaded vibest reports " + e.Actual + ", not " + e.Expected
	case KindReplaceFailed:
		if e.RolledBack {
			return e.Message + " (rolled back to previous install)"
		}
		return e.Message
	}
	return sock.OSErrorText(e.Err)
}

func (e *Error) noReleaseText() string {
	listed := "it names none"
	if len(e.Found) > 0 {
		listed = "it names " + strings.Join(e.Found, ", ")
	}
	if e.Channel == Stable {
		return fmt.Sprintf("no stable vibest release yet (%s: %s); the newest beta: vibest upgrade --beta", e.URL, listed)
	}
	return fmt.Sprintf("no vibest release at %s (%s)", e.URL, listed)
}

func (e *Error) Unwrap() error {
	return e.Err
}

func ioError(err error) *Error {
	return &Error{Kind: KindIO, Err: err}
}

func httpError(url, message string) *Error {
	return &Error{Kind: KindHTTP, URL: url, Message: message}
}

func probeFailed(detail string) *Error {
	return &Error{Kind: KindProbeFailed, Message: detail}
}

func archiveError(detail string) *Error {
	return &Error{Kind: KindArchive, Message: detail}
}

func unsafeArchivePath(path string) *Error {
	return &Error{Kind: KindUnsafeArchivePath, Path: path}
}

func replaceFailed(message string) *Error {
	return &Error{Kind: KindReplaceFailed, Message: message, RolledBack: true}
}
