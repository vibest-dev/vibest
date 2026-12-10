package update

import (
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const probeTimeout = 15 * time.Second

type FindingMark string

const (
	MarkOK      FindingMark = "ok"
	MarkProblem FindingMark = "problem"
	MarkNote    FindingMark = "note"
)

type Finding struct {
	Mark FindingMark
	Text string
	Fix  string
}

type PathVibest struct {
	Link string
	Real string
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
		if !containsReal(found, real) {
			found = append(found, PathVibest{Link: link, Real: real})
		}
	}
	return found
}

func containsReal(found []PathVibest, real string) bool {
	for _, entry := range found {
		if entry.Real == real {
			return true
		}
	}
	return false
}

func ExtraVibestsInPath(pathEnv string) []Finding {
	found := FindVibestsOnPath(pathEnv)
	if len(found) < 2 {
		return nil
	}
	versions := make([]string, len(found))
	var wg sync.WaitGroup
	for i, entry := range found {
		wg.Go(func() {
			versions[i] = probeVersionText(entry.Link)
		})
	}
	wg.Wait()

	findings := make([]Finding, 0, len(found))
	for i, entry := range found {
		if i == 0 {
			findings = append(findings, Finding{
				Mark: MarkNote,
				Text: entry.Link + " " + versions[i] + " runs as vibest; " + strconv.Itoa(len(found)-1) + " more on PATH",
			})
			continue
		}
		findings = append(findings, Finding{
			Mark: MarkProblem,
			Text: entry.Link + " " + versions[i] + " is also on PATH, behind the first",
			Fix:  RemoveCommand(entry.Link, entry.Real),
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
