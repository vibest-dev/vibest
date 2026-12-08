package update

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/vibest-dev/vibest/go/sock"
)

var tempSeq atomic.Uint64

type InstalledLayout struct {
	Version         string
	VersionDir      string
	BinLink         string
	PreviousVersion string
}

type previousBinKind int

const (
	noPreviousBin previousBinKind = iota
	previousSymlink
	previousFile
)

type previousBin struct {
	kind previousBinKind
	path string
}

type installRollback struct {
	binLink            string
	previousBin        previousBin
	currentFile        string
	previousVersion    string
	binRecordFile      string
	previousBinRecord  string
	createdVersionDir  string
	replacedVersionDir string
}

func (r *installRollback) rollback(binReplaced bool) {
	restoreRecord(r.currentFile, r.previousVersion)
	restoreRecord(r.binRecordFile, r.previousBinRecord)
	switch {
	case binReplaced && r.previousBin.kind == noPreviousBin:
		_ = os.Remove(r.binLink)
	case binReplaced && r.previousBin.kind == previousSymlink:
		parent, ok := parentPath(r.binLink)
		if !ok || parent == "" {
			parent = "."
		}
		tmp := joinPath(parent, uniqueTempName(".vibest.restore"))
		_ = os.Remove(tmp)
		if os.Symlink(r.previousBin.path, tmp) == nil {
			_ = os.Rename(tmp, r.binLink)
		}
	case binReplaced && r.previousBin.kind == previousFile:
		_ = os.Rename(r.previousBin.path, r.binLink)
	case r.previousBin.kind == previousFile:
		_ = os.Remove(r.previousBin.path)
	}
	if r.createdVersionDir != "" {
		_ = os.RemoveAll(r.createdVersionDir)
		if r.replacedVersionDir != "" {
			_ = os.Rename(r.replacedVersionDir, r.createdVersionDir)
		}
	}
}

func (r *installRollback) discardBackup() {
	if r.previousBin.kind == previousFile {
		_ = os.Remove(r.previousBin.path)
	}
	if r.replacedVersionDir != "" {
		_ = os.RemoveAll(r.replacedVersionDir)
	}
}

func InstallVersionedLayout(stagedDir, version, shareDir, binDir string, verifyVersion bool) (InstalledLayout, error) {
	if version == "" || strings.Contains(version, "/") || strings.HasPrefix(version, ".") {
		return InstalledLayout{}, &Error{Kind: KindInvalidVersion, Message: "invalid install version: " + debugString(version)}
	}
	stagedBin := joinPath(stagedDir, "bin/vibest")
	if !isFile(stagedBin) {
		return InstalledLayout{}, archiveError("staged archive is missing " + stagedBin)
	}
	if verifyVersion {
		if err := verifyBinaryReportsVersion(stagedBin, version); err != nil {
			return InstalledLayout{}, err
		}
	}

	versionsDir := joinPath(shareDir, "versions")
	if err := os.MkdirAll(versionsDir, 0o777); err != nil {
		return InstalledLayout{}, ioError(err)
	}
	if err := os.MkdirAll(binDir, 0o777); err != nil {
		return InstalledLayout{}, ioError(err)
	}

	versionDir := joinPath(versionsDir, version)
	replacedVersionDir := ""
	if _, err := os.Stat(versionDir); err == nil {
		aside := joinPath(versionsDir, uniqueTempName(".replaced"))
		if err := os.Rename(versionDir, aside); err != nil {
			return InstalledLayout{}, ioError(err)
		}
		replacedVersionDir = aside
	}
	if err := moveDirectoryAtomic(stagedDir, versionDir, versionsDir); err != nil {
		if replacedVersionDir != "" {
			_ = os.Rename(replacedVersionDir, versionDir)
		}
		return InstalledLayout{}, err
	}

	targetBin := joinPath(versionDir, "bin/vibest")
	binLink := joinPath(binDir, "vibest")
	currentFile := joinPath(shareDir, "current")
	binRecordFile := joinPath(shareDir, "bin")

	previous, err := snapshotExistingBin(binLink, binDir)
	if err != nil {
		_ = os.RemoveAll(versionDir)
		if replacedVersionDir != "" {
			_ = os.Rename(replacedVersionDir, versionDir)
		}
		return InstalledLayout{}, replaceFailed(fmt.Sprintf("could not back up %s: %s", binLink, sock.OSErrorText(err)))
	}

	state := &installRollback{
		binLink:            binLink,
		previousBin:        previous,
		currentFile:        currentFile,
		previousVersion:    readTrimmedRecord(currentFile),
		binRecordFile:      binRecordFile,
		previousBinRecord:  readTrimmedRecord(binRecordFile),
		createdVersionDir:  versionDir,
		replacedVersionDir: replacedVersionDir,
	}

	tmpLink := joinPath(binDir, uniqueTempName(".vibest.new"))
	_ = os.Remove(tmpLink)
	if err := os.Symlink(targetBin, tmpLink); err != nil {
		state.rollback(false)
		return InstalledLayout{}, replaceFailed(fmt.Sprintf("could not stage symlink %s: %s", binLink, sock.OSErrorText(err)))
	}

	err = writeTextAtomic(binRecordFile, binDir+"\n")
	if err == nil {
		err = writeTextAtomic(currentFile, version+"\n")
	}
	if err != nil {
		_ = os.Remove(tmpLink)
		state.rollback(false)
		return InstalledLayout{}, replaceFailed("could not update install metadata: " + sock.OSErrorText(err))
	}

	if err := os.Rename(tmpLink, binLink); err != nil {
		_ = os.Remove(tmpLink)
		state.rollback(false)
		return InstalledLayout{}, replaceFailed(fmt.Sprintf("could not replace %s: %s", binLink, sock.OSErrorText(err)))
	}

	if verifyVersion {
		if err := verifyBinaryReportsVersion(binLink, version); err != nil {
			state.rollback(true)
			return InstalledLayout{}, replaceFailed(fmt.Sprintf("%s verification failed: %s", binLink, err))
		}
	}

	state.discardBackup()
	return InstalledLayout{
		Version:         version,
		VersionDir:      versionDir,
		BinLink:         binLink,
		PreviousVersion: state.previousVersion,
	}, nil
}

func LinkVersion(shareDir, binDir, targetBin, version string) error {
	binLink := joinPath(binDir, "vibest")
	tmpLink := joinPath(binDir, uniqueTempName(".vibest.new"))
	if err := os.Symlink(targetBin, tmpLink); err != nil {
		return ioError(err)
	}
	if err := os.Rename(tmpLink, binLink); err != nil {
		_ = os.Remove(tmpLink)
		return ioError(err)
	}
	if err := writeTextAtomic(joinPath(shareDir, "current"), version+"\n"); err != nil {
		return ioError(err)
	}
	return nil
}

func verifyBinaryReportsVersion(bin, expected string) error {
	reported, err := ProbeBinaryVersion([]string{bin}, 15*time.Second)
	if err == nil && reported == expected {
		return nil
	}
	if err == nil {
		return &Error{Kind: KindVerificationFailed, Expected: expected, Actual: reported}
	}
	var updateErr *Error
	if errors.As(err, &updateErr) && updateErr.Kind == KindProbeFailed {
		return &Error{Kind: KindVerificationFailed, Expected: expected, Actual: "unreadable (" + updateErr.Message + ")"}
	}
	return err
}

func snapshotExistingBin(binLink, binDir string) (previousBin, error) {
	info, err := os.Lstat(binLink)
	if errors.Is(err, fs.ErrNotExist) {
		return previousBin{kind: noPreviousBin}, nil
	}
	if err != nil {
		return previousBin{}, err
	}
	if info.Mode()&fs.ModeSymlink != 0 {
		target, err := os.Readlink(binLink)
		if err != nil {
			return previousBin{}, err
		}
		return previousBin{kind: previousSymlink, path: target}, nil
	}
	backup := joinPath(binDir, uniqueTempName(".vibest.bak"))
	if err := createBackupFile(binLink, backup); err != nil {
		return previousBin{}, err
	}
	return previousBin{kind: previousFile, path: backup}, nil
}

func readTrimmedRecord(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

func restoreRecord(path, previous string) {
	if previous == "" {
		_ = os.Remove(path)
		return
	}
	_ = writeTextAtomic(path, previous+"\n")
}

func moveDirectoryAtomic(source, destination, parentDir string) error {
	err := os.Rename(source, destination)
	if err == nil {
		return nil
	}
	if !errors.Is(err, syscall.EXDEV) {
		return ioError(err)
	}
	siblingTmp := joinPath(parentDir, uniqueTempName(".staging"))
	if err := copyDirRecursive(source, siblingTmp); err != nil {
		return ioError(err)
	}
	if err := os.Rename(siblingTmp, destination); err != nil {
		_ = os.RemoveAll(siblingTmp)
		return ioError(err)
	}
	_ = os.RemoveAll(source)
	return nil
}

func copyDirRecursive(source, destination string) error {
	if err := os.MkdirAll(destination, 0o777); err != nil {
		return err
	}
	entries, err := os.ReadDir(source)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		srcPath := joinPath(source, entry.Name())
		dstPath := joinPath(destination, entry.Name())
		if entry.IsDir() {
			err = copyDirRecursive(srcPath, dstPath)
		} else {
			err = copyWithPermissions(srcPath, dstPath)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func copyWithPermissions(source, destination string) error {
	info, err := os.Stat(source)
	if err != nil {
		return err
	}
	mode := info.Mode() & (fs.ModePerm | fs.ModeSetuid | fs.ModeSetgid | fs.ModeSticky)
	in, err := os.Open(source)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(destination, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	return os.Chmod(destination, mode)
}

func createBackupFile(source, backup string) error {
	_ = os.Remove(backup)
	if os.Link(source, backup) == nil {
		return nil
	}
	return copyWithPermissions(source, backup)
}

func writeTextAtomic(path, content string) error {
	parent, ok := parentPath(path)
	if !ok || parent == "" {
		parent = "."
	}
	tmp := joinPath(parent, uniqueTempName(".vibest-meta"))
	if err := os.WriteFile(tmp, []byte(content), 0o666); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func uniqueTempName(prefix string) string {
	seq := tempSeq.Add(1) - 1
	return fmt.Sprintf("%s.%d.%d", prefix, os.Getpid(), seq)
}
