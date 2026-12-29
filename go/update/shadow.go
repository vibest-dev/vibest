package update

import (
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const probeTimeout = 15 * time.Second

type FindingMark string

const (
	MarkProblem FindingMark = "problem"
	MarkNote    FindingMark = "note"
)

type Finding struct {
	Mark FindingMark
	Text string
	Fix  string
}

type PathVibest struct {
	Link              string
	Real              string
	LinkDir           string
	Version           string
	LinkNeedsRoot     bool
	PackagesNeedsRoot bool
}

func FindVibestsOnPath(pathEnv string) []PathVibest {
	var found []PathVibest
	for _, dir := range strings.Split(pathEnv, ":") {
		if dir == "" {
			continue
		}
		link := joinPath(dir, "vibest")
		real, err := canonicalize(link)
		if err != nil || !isFile(real) {
			continue
		}
		linkDir, err := canonicalize(dir)
		if err != nil || slices.ContainsFunc(found, func(entry PathVibest) bool { return entry.Real == real }) {
			continue
		}
		packages, _, _ := strings.Cut(real, "/@vibest/")
		found = append(found, PathVibest{Link: link, Real: real, LinkDir: linkDir, LinkNeedsRoot: needsRoot(linkDir), PackagesNeedsRoot: needsRoot(packages)})
	}
	return dropVersionFoldersOfSameInstall(found)
}

func dropVersionFoldersOfSameInstall(found []PathVibest) []PathVibest {
	kept := make([]PathVibest, 0, len(found))
	for i, entry := range found {
		if share, ok := extractCurlShareDir(joinPath(entry.LinkDir, "vibest")); ok && hasSameInstall(found, i, share) {
			continue
		}
		kept = append(kept, entry)
	}
	return kept
}

func hasSameInstall(found []PathVibest, skip int, share string) bool {
	for i, other := range found {
		if i == skip {
			continue
		}
		otherShare, ok := extractCurlShareDir(other.Real)
		if !ok || otherShare != share {
			continue
		}
		if _, isVersionDir := extractCurlShareDir(joinPath(other.LinkDir, "vibest")); !isVersionDir || i > skip {
			return true
		}
	}
	return false
}

func needsRoot(dir string) bool {
	const write = 2
	return syscall.Access(dir, write) != nil
}

func ExtraVibestsInPath(pathEnv string) []Finding {
	found := FindVibestsOnPath(pathEnv)
	if len(found) < 2 {
		return nil
	}
	var wg sync.WaitGroup
	for i, entry := range found {
		wg.Go(func() {
			found[i].Version = probeVersionText(entry.Link)
		})
	}
	wg.Wait()

	findings := make([]Finding, 0, len(found))
	for i, entry := range found {
		if i == 0 {
			findings = append(findings, Finding{
				Mark: MarkNote,
				Text: entry.Link + " " + entry.Version + " runs as vibest; " + strconv.Itoa(len(found)-1) + " more on PATH",
			})
			continue
		}
		findings = append(findings, Finding{
			Mark: MarkProblem,
			Text: entry.Link + " " + entry.Version + " is also on PATH, behind the first",
			Fix:  RemoveCommand(entry),
		})
	}
	return findings
}

func probeVersionText(link string) string {
	version, err := ProbeBinaryVersion([]string{link}, probeTimeout)
	if err == nil {
		return version
	}
	if updateErr, ok := err.(*Error); ok && updateErr.Kind == KindProbeFailed {
		return "unreadable (" + updateErr.Message + ")"
	}
	return "unreadable (" + err.Error() + ")"
}

func ExtraVibests() []Finding {
	return ExtraVibestsInPath(os.Getenv("PATH"))
}
