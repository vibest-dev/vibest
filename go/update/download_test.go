package update

import (
	"crypto/sha256"
	"fmt"
	"testing"
)

func TestParsesGNUAndBareChecksumFiles(t *testing.T) {
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte("hello vibest")))
	multi := digest + "  github/vibest-darwin-arm64.tar.gz\n" + digest + " *vibest-linux-x64.tar.gz\n"
	for _, asset := range []string{"vibest-darwin-arm64.tar.gz", "vibest-linux-x64.tar.gz"} {
		if got, err := FindExpectedChecksum(multi, asset, "SHA256SUMS"); err != nil || got != digest {
			t.Errorf("%s: %q, %v", asset, got, err)
		}
	}
	if got, err := FindExpectedChecksum(digest+"\n", "anything.tar.gz", "file.sha256"); err != nil || got != digest {
		t.Errorf("bare: %q, %v", got, err)
	}
	_, err := FindExpectedChecksum(multi, "missing.tar.gz", "SHA256SUMS")
	if err == nil || err.Error() != "no SHA-256 entry for missing.tar.gz in SHA256SUMS" {
		t.Errorf("missing: %v", err)
	}
	_, err = FindExpectedChecksum("nothex  a.tar.gz\n", "a.tar.gz", "SHA256SUMS")
	if err == nil || err.Error() != "invalid SHA-256 checksum format: nothex  a.tar.gz" {
		t.Errorf("invalid: %v", err)
	}
}

func TestValidatesArchivePathsAllowsRootDotDirAndRejectsTraversal(t *testing.T) {
	for _, path := range []string{".", "./"} {
		if _, skip, err := validateRelativeEntryPath(path, true); !skip || err != nil {
			t.Errorf("%q dir: skip=%v err=%v", path, skip, err)
		}
	}
	if _, _, err := validateRelativeEntryPath(".", false); err == nil {
		t.Error(". regular must be rejected")
	}
	if got, skip, err := validateRelativeEntryPath("./bin/vibest", false); got != "bin/vibest" || skip || err != nil {
		t.Errorf("./bin/vibest = %q %v %v", got, skip, err)
	}
	for _, path := range []string{"../escape", "/etc/passwd", "bin/../../escape"} {
		_, _, err := validateRelativeEntryPath(path, false)
		if err == nil || err.Error() != "refusing unsafe archive entry path: "+path {
			t.Errorf("%q: %v", path, err)
		}
	}
}

func TestFormatsMegabytesLikeTSHelper(t *testing.T) {
	if FormatMegabytes(12_340_000) != "12.3 MB" || FormatMegabytes(0) != "0.0 MB" {
		t.Fatal(FormatMegabytes(12_340_000), FormatMegabytes(0))
	}
}
