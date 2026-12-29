package update

import (
	"archive/tar"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/vibest-dev/vibest/go/internal/testkit"
)

func writeArchive(t *testing.T, path string, entries []tarEntry) {
	t.Helper()
	if err := os.WriteFile(path, buildTarGz(t, entries), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestExtractTarGzAcceptsDotRootDirAndRejectsSymlinksHardlinksAndTraversal(t *testing.T) {
	temp := testkit.TempDir(t)

	dotRoot := temp + "/dot-root.tar.gz"
	writeArchive(t, dotRoot, []tarEntry{
		{header: tar.Header{Name: ".", Mode: 0o755, Typeflag: tar.TypeDir}},
		regular("./bin/vibest", 0o755, "hello"),
	})
	extracted, err := ExtractTarGz(dotRoot, temp+"/dot-out")
	if err != nil || !reflect.DeepEqual(extracted, []string{"bin/vibest"}) || readFile(t, temp+"/dot-out/bin/vibest") != "hello" {
		t.Fatalf("dot root: %v, %v", extracted, err)
	}

	traversal := temp + "/traversal.tar.gz"
	writeArchive(t, traversal, []tarEntry{regular("../escaped.txt", 0o644, "evil")})
	_, err = ExtractTarGz(traversal, temp+"/out-traversal")
	if updateErrorKind(err) != KindUnsafeArchivePath || err.Error() != "refusing unsafe archive entry path: ../escaped.txt" || exists(temp+"/escaped.txt") {
		t.Fatalf("traversal: %v", err)
	}

	symlinks := temp + "/chained-symlink.tar.gz"
	writeArchive(t, symlinks, []tarEntry{
		{header: tar.Header{Name: "a/link", Linkname: "..", Typeflag: tar.TypeSymlink}},
		{header: tar.Header{Name: "b/escape", Linkname: "../a/link/..", Typeflag: tar.TypeSymlink}},
	})
	_, err = ExtractTarGz(symlinks, temp+"/out-symlink")
	if updateErrorKind(err) != KindUnsafeArchivePath || err.Error() != "refusing unsafe archive entry path: a/link" {
		t.Fatalf("symlink: %v", err)
	}

	hardlink := temp + "/hardlink.tar.gz"
	writeArchive(t, hardlink, []tarEntry{{header: tar.Header{Name: "bin/alias", Linkname: "bin/vibest", Typeflag: tar.TypeLink}}})
	_, err = ExtractTarGz(hardlink, temp+"/out-hardlink")
	if updateErrorKind(err) != KindUnsafeArchivePath {
		t.Fatalf("hardlink: %v", err)
	}

	garbage := temp + "/garbage.tar.gz"
	if err := os.WriteFile(garbage, []byte("not a gzip file at all"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err = ExtractTarGz(garbage, temp+"/out-garbage")
	if err == nil || err.Error() != "archive extraction failed: invalid gzip header" {
		t.Fatalf("garbage: %v", err)
	}
}

func TestExtractTarGzSetsModeAndMtime(t *testing.T) {
	temp := testkit.TempDir(t)
	archive := temp + "/modes.tar.gz"
	writeArchive(t, archive, []tarEntry{
		{header: tar.Header{Name: "dir/", Mode: 0o750, Typeflag: tar.TypeDir}},
		{header: tar.Header{Name: "dir/file", Mode: 0o4640, Typeflag: tar.TypeReg, ModTime: time.Unix(1_700_000_000, 0)}, body: "x"},
		regular("zero", 0o600, "y"),
	})
	if _, err := ExtractTarGz(archive, temp+"/out"); err != nil {
		t.Fatal(err)
	}
	checks := []struct {
		path  string
		mode  os.FileMode
		mtime int64
	}{
		{temp + "/out/dir/file", 0o640, 1_700_000_000},
		{temp + "/out/zero", 0o600, 1},
	}
	for _, c := range checks {
		info, err := os.Stat(c.path)
		if err != nil || info.Mode().Perm() != c.mode || info.Mode()&os.ModeSetuid != 0 || info.ModTime().Unix() != c.mtime {
			t.Errorf("%s: %v %v", c.path, info, err)
		}
	}
	if info, err := os.Stat(temp + "/out/dir"); err != nil || info.Mode().Perm() != 0o750 {
		t.Errorf("dir: %v %v", info, err)
	}
}

func TestVersionedInstallProbesBeforeMoveAndRollsBackNonSymlinkBinAndMetadata(t *testing.T) {
	temp := testkit.TempDir(t)
	shareDir, binDir := temp+"/share", temp+"/bin"
	for _, dir := range []string{shareDir, binDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	existingBin := binDir + "/vibest"
	testkit.WriteExecutable(t, existingBin, "#!/bin/sh\necho 'vibest v0.1.0'\n")
	writeText(t, shareDir+"/current", "0.1.0\n")

	stageBadPre := temp + "/stage-bad-pre"
	testkit.WriteExecutable(t, stageBadPre+"/bin/vibest", "#!/bin/sh\necho 'vibest v9.9.9'\n")
	_, err := InstallVersionedLayout(stageBadPre, "0.2.0", shareDir, binDir, true)
	if updateErrorKind(err) != KindVerificationFailed || err.Error() != "the downloaded vibest reports 9.9.9, not 0.2.0" {
		t.Fatalf("pre: %v", err)
	}
	expectUntouched(t, shareDir, existingBin)

	stageBadPost := temp + "/stage-bad-post"
	testkit.WriteExecutable(t, stageBadPost+"/bin/vibest", "#!/bin/sh\nif [ -L \"$0\" ]; then echo 'vibest v9.9.9'; else echo 'vibest v0.2.0'; fi\n")
	_, err = InstallVersionedLayout(stageBadPost, "0.2.0", shareDir, binDir, true)
	want := existingBin + " verification failed: the downloaded vibest reports 9.9.9, not 0.2.0 (rolled back to previous install)"
	if updateErrorKind(err) != KindReplaceFailed || err.Error() != want {
		t.Fatalf("post: %v", err)
	}
	expectUntouched(t, shareDir, existingBin)
	if info, err := os.Lstat(existingBin); err != nil || info.Mode()&os.ModeSymlink != 0 {
		t.Fatal("existing bin must stay a regular file")
	}
	if !strings.Contains(readFile(t, existingBin), "0.1.0") {
		t.Fatal("existing bin content changed")
	}
	if entries, _ := os.ReadDir(binDir); len(entries) != 1 {
		t.Fatalf("bin dir leftovers: %v", entries)
	}

	stageV1 := temp + "/stage-v1"
	testkit.WriteExecutable(t, stageV1+"/bin/vibest", "#!/bin/sh\necho 'vibest v0.1.0'\n")
	installed, err := InstallVersionedLayout(stageV1, "0.1.0", shareDir, binDir, true)
	if err != nil || installed.PreviousVersion != "0.1.0" {
		t.Fatalf("v1: %+v, %v", installed, err)
	}

	writeText(t, shareDir+"/versions/0.1.0/tsconfig.json", "{}")
	stageV1Again := temp + "/stage-v1-again"
	testkit.WriteExecutable(t, stageV1Again+"/bin/vibest", "#!/bin/sh\necho 'vibest v0.1.0'\n")
	if _, err := InstallVersionedLayout(stageV1Again, "0.1.0", shareDir, binDir, true); err != nil {
		t.Fatal(err)
	}

	stageV1Different := temp + "/stage-v1-different"
	testkit.WriteExecutable(t, stageV1Different+"/bin/vibest", "#!/bin/sh\necho 'vibest v0.1.0-rebuilt'\n")
	if _, err := InstallVersionedLayout(stageV1Different, "0.1.0", shareDir, binDir, false); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(readFile(t, shareDir+"/versions/0.1.0/bin/vibest"), "0.1.0-rebuilt") {
		t.Fatal("rebuilt binary not installed")
	}
	if exists(shareDir + "/versions/0.1.0/tsconfig.json") {
		t.Fatal("stale file kept")
	}
	if entries, _ := os.ReadDir(shareDir + "/versions"); len(entries) != 1 {
		t.Fatalf("the replaced copy of 0.1.0 is left behind: %v", entries)
	}

	_, err = InstallVersionedLayout(stageV1, "../x", shareDir, binDir, false)
	if err == nil || err.Error() != "invalid install version: \"../x\"" {
		t.Fatalf("invalid version: %v", err)
	}
	_, err = InstallVersionedLayout(temp+"/missing", "0.3.0", shareDir, binDir, false)
	if err == nil || err.Error() != "archive extraction failed: staged archive is missing "+temp+"/missing/bin/vibest" {
		t.Fatalf("missing stage: %v", err)
	}
}

func writeText(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func expectUntouched(t *testing.T, shareDir, existingBin string) {
	t.Helper()
	if exists(shareDir + "/versions/0.2.0") {
		t.Fatal("versions/0.2.0 must not exist")
	}
	if readFile(t, shareDir+"/current") != "0.1.0\n" {
		t.Fatal("records changed")
	}
	if !exists(existingBin) {
		t.Fatal("existing bin removed")
	}
}

func TestLinkVersionPointsBinAndWritesCurrent(t *testing.T) {
	temp := testkit.TempDir(t)
	if err := os.MkdirAll(temp+"/bin", 0o755); err != nil {
		t.Fatal(err)
	}
	if err := LinkVersion(temp, temp+"/bin", "/target/vibest", "0.5.0"); err != nil {
		t.Fatal(err)
	}
	if link, _ := os.Readlink(temp + "/bin/vibest"); link != "/target/vibest" || readFile(t, temp+"/current") != "0.5.0\n" {
		t.Fatalf("link = %q", link)
	}
}

func TestProbeBinaryVersionRejectsNonzeroExitEvenWithSemverStdout(t *testing.T) {
	temp := testkit.TempDir(t)
	failing := temp + "/vibest"
	testkit.WriteExecutable(t, failing, "#!/bin/sh\necho 'vibest v0.2.0'\necho 'boom' >&2\nexit 1\n")
	_, err := ProbeBinaryVersion([]string{failing}, 5*time.Second)
	if updateErrorKind(err) != KindProbeFailed || err.Error() != "boom" {
		t.Fatalf("nonzero: %v", err)
	}

	silent := temp + "/silent"
	testkit.WriteExecutable(t, silent, "#!/bin/sh\nexit 3\n")
	if _, err := ProbeBinaryVersion([]string{silent}, 5*time.Second); err == nil || err.Error() != "exit 3" {
		t.Fatalf("silent: %v", err)
	}

	if _, err := ProbeBinaryVersion([]string{temp + "/absent"}, 5*time.Second); err == nil || err.Error() != "No such file or directory (os error 2)" {
		t.Fatalf("absent: %v", err)
	}

	slow := temp + "/slow"
	testkit.WriteExecutable(t, slow, "#!/bin/sh\nsleep 5\n")
	if _, err := ProbeBinaryVersion([]string{slow}, time.Second); err == nil || err.Error() != "no answer in 1s" {
		t.Fatalf("slow: %v", err)
	}
}

func TestUpdateNoticeFromEnvTreatsEmptySessionAsUnset(t *testing.T) {
	t.Setenv("VIBEST_SESSION_ID", "")
	if got, ok := UpdateNoticeFromEnv("0.1.0", "0.2.0"); !ok || got != "vibest 0.2.0 is available (current: 0.1.0); upgrade with: vibest upgrade" {
		t.Fatalf("notice = %q, %v", got, ok)
	}
	t.Setenv("VIBEST_SESSION_ID", "ses_123")
	if _, ok := UpdateNoticeFromEnv("0.1.0", "0.2.0"); ok {
		t.Fatal("session must suppress")
	}
}

func TestDetectsShadowedAndUnreadableVibestBinariesOnPath(t *testing.T) {
	temp := testkit.TempDir(t)
	first, alias, second, unreadable := temp+"/first", temp+"/alias", temp+"/second", temp+"/unreadable"
	testkit.WriteExecutable(t, first+"/vibest", "#!/bin/sh\necho 'vibest v0.2.0'\n")
	if err := os.MkdirAll(alias, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(first+"/vibest", alias+"/vibest"); err != nil {
		t.Fatal(err)
	}
	testkit.WriteExecutable(t, second+"/vibest", "#!/bin/sh\necho 'vibest v0.1.0'\n")
	testkit.WriteExecutable(t, unreadable+"/vibest", "#!/bin/sh\necho 'not-a-version'\n")

	if findings := ExtraVibestsInPath(first + ":" + alias); len(findings) != 0 {
		t.Fatalf("dedup: %v", findings)
	}

	findings := ExtraVibestsInPath(strings.Join([]string{first, alias, "", second, unreadable}, ":"))
	want := []Finding{
		{Mark: MarkNote, Text: first + "/vibest 0.2.0 runs as vibest; 2 more on PATH"},
		{Mark: MarkProblem, Text: second + "/vibest 0.1.0 is also on PATH, behind the first", Fix: "rm " + second + "/vibest"},
		{Mark: MarkProblem, Text: unreadable + "/vibest unreadable (\"not-a-version\") is also on PATH, behind the first", Fix: "rm " + unreadable + "/vibest"},
	}
	if !reflect.DeepEqual(findings, want) {
		t.Fatalf("findings = %#v", findings)
	}
}

func TestVersionFolderOfSameInstallDoesNotWarnAgainstItsBinLink(t *testing.T) {
	temp, err := filepath.EvalSymlinks(testkit.TempDir(t))
	if err != nil {
		t.Fatal(err)
	}
	share, bin, other := temp+"/.local/share/vibest", temp+"/.local/bin", temp+"/other"
	oldDir := share + "/versions/0.0.11/bin"
	newDir := share + "/versions/0.0.12/bin"
	testkit.WriteExecutable(t, oldDir+"/vibest", "#!/bin/sh\necho 'vibest v0.0.11'\n")
	testkit.WriteExecutable(t, newDir+"/vibest", "#!/bin/sh\necho 'vibest v0.0.12'\n")
	testkit.Symlink(t, newDir+"/vibest", bin+"/vibest")
	testkit.WriteExecutable(t, other+"/vibest", "#!/bin/sh\necho 'vibest v0.0.9'\n")

	if findings := ExtraVibestsInPath(oldDir + ":" + bin); len(findings) != 0 {
		t.Fatalf("same install version folder before bin: %#v", findings)
	}
	if findings := ExtraVibestsInPath(bin + ":" + oldDir); len(findings) != 0 {
		t.Fatalf("same install version folder after bin: %#v", findings)
	}

	findings := ExtraVibestsInPath(strings.Join([]string{oldDir, bin, other}, ":"))
	want := []Finding{
		{Mark: MarkNote, Text: bin + "/vibest 0.0.12 runs as vibest; 1 more on PATH"},
		{Mark: MarkProblem, Text: other + "/vibest 0.0.9 is also on PATH, behind the first", Fix: "rm " + other + "/vibest"},
	}
	if !reflect.DeepEqual(findings, want) {
		t.Fatalf("with genuine extra install: findings = %#v", findings)
	}

	separateOld := temp + "/elsewhere/share/vibest/versions/0.0.11/bin"
	testkit.WriteExecutable(t, separateOld+"/vibest", "#!/bin/sh\necho 'vibest v0.0.11'\n")
	if findings := ExtraVibestsInPath(separateOld + ":" + bin); len(findings) != 2 {
		t.Fatalf("separate install share dir must still warn: %#v", findings)
	}
}

func TestAnotherNpmVibestOnPathComesWithACommandThatRemovesIt(t *testing.T) {
	temp, err := filepath.EvalSymlinks(testkit.TempDir(t))
	if err != nil {
		t.Fatal(err)
	}
	first, prefix, byHand := temp+"/first", temp+"/node", temp+"/by-hand"
	testkit.WriteExecutable(t, first+"/vibest", "#!/bin/sh\necho 'vibest v0.2.0'\n")
	testkit.WriteExecutable(t, prefix+"/lib/node_modules/@vibest/cli/bin/vibest", "#!/bin/sh\necho 'vibest v0.1.0'\n")
	testkit.Symlink(t, "../lib/node_modules/@vibest/cli/bin/vibest", prefix+"/bin/vibest")
	testkit.Symlink(t, prefix+"/bin/vibest", byHand+"/vibest")
	fix := func(dir string) string {
		findings := ExtraVibestsInPath(first + ":" + dir)
		if len(findings) != 2 || findings[1].Text != dir+"/vibest 0.1.0 is also on PATH, behind the first" {
			t.Fatalf("findings = %#v", findings)
		}
		return findings[1].Fix
	}

	uninstall := "npm uninstall -g --prefix " + prefix + " @vibest/cli"
	if got := fix(prefix + "/bin"); got != uninstall {
		t.Fatalf("npm's own link: %s", got)
	}
	if got := fix(byHand); got != uninstall+" && rm "+byHand+"/vibest" {
		t.Fatalf("a link made by hand: %s", got)
	}
	testkit.ReadOnlyUntilTheEnd(t, prefix+"/lib/node_modules", byHand)
	if got := fix(byHand); got != "sudo env PATH="+prefix+`/bin:"$PATH" `+uninstall+" && sudo rm "+byHand+"/vibest" {
		t.Fatalf("a prefix and a link of root: %s", got)
	}
}

func TestDebugStringEscapes(t *testing.T) {
	cases := map[string]string{
		"plain":         "\"plain\"",
		"a\"b\\c":       "\"a\\\"b\\\\c\"",
		"x\ny\tz\r\x00": "\"x\\ny\\tz\\r\\0\"",
		"\x1b":          "\"\\u{1b}\"",
		"café ok":       "\"café ok\"",
	}
	for input, want := range cases {
		if got := debugString(input); got != want {
			t.Errorf("debugString(%q) = %s, want %s", input, got, want)
		}
	}
}
