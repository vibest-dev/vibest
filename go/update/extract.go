package update

import (
	"archive/tar"
	"compress/flate"
	"compress/gzip"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/vibest-dev/vibest/go/sock"
)

func ExtractTarGz(archivePath, destDir string) ([]string, error) {
	if err := os.MkdirAll(destDir, 0o777); err != nil {
		return nil, ioError(err)
	}
	file, err := os.Open(archivePath)
	if err != nil {
		return nil, ioError(err)
	}
	defer file.Close()
	decoder, err := gzip.NewReader(file)
	if err != nil {
		return nil, archiveError(archiveErrorText(err))
	}
	reader := tar.NewReader(decoder)
	extracted := []string{}
	for {
		header, err := reader.Next()
		if err == io.EOF {
			return extracted, nil
		}
		if err != nil && !errors.Is(err, tar.ErrInsecurePath) {
			return nil, archiveError(archiveErrorText(err))
		}
		if header.Typeflag != tar.TypeReg && header.Typeflag != tar.TypeDir {
			return nil, unsafeArchivePath(header.Name)
		}
		isDir := header.Typeflag == tar.TypeDir
		relative, skip, err := validateRelativeEntryPath(header.Name, isDir)
		if err != nil {
			return nil, err
		}
		if skip {
			continue
		}
		if err := unpackEntry(reader, header, destDir, relative, isDir); err != nil {
			return nil, err
		}
		extracted = append(extracted, relative)
	}
}

func archiveErrorText(err error) string {
	var corrupt flate.CorruptInputError
	switch {
	case errors.Is(err, gzip.ErrHeader):
		return "invalid gzip header"
	case errors.As(err, &corrupt):
		return "corrupt deflate stream"
	case errors.Is(err, tar.ErrHeader):
		return "archive header checksum mismatch"
	}
	return sock.OSErrorText(err)
}

func validateRelativeEntryPath(path string, isDir bool) (string, bool, error) {
	if strings.HasPrefix(path, "/") {
		return "", false, unsafeArchivePath(path)
	}
	segments := strings.Split(path, "/")
	sawCurDir := segments[0] == "."
	var parts []string
	for _, segment := range segments {
		switch segment {
		case "", ".":
			continue
		case "..":
			return "", false, unsafeArchivePath(path)
		}
		parts = append(parts, segment)
	}
	if len(parts) == 0 {
		if sawCurDir && isDir {
			return "", true, nil
		}
		return "", false, unsafeArchivePath(path)
	}
	return strings.Join(parts, "/"), false, nil
}

func unpackEntry(reader io.Reader, header *tar.Header, destDir, relative string, isDir bool) error {
	fileDst := joinPath(destDir, relative)
	parent, _ := parentPath(fileDst)
	if err := ensureDirCreated(destDir, parent); err != nil {
		return archiveError("failed to create `" + parent + "`")
	}
	if message, ok := validateInsideDst(destDir, parent); !ok {
		return archiveError(message)
	}
	unpack := unpackFile
	if isDir {
		unpack = unpackDir
	}
	if err := unpack(reader, header, fileDst); err != nil {
		return archiveError("failed to unpack `" + fileDst + "`")
	}
	return nil
}

func ensureDirCreated(destDir, dir string) error {
	var toCreate []string
	ancestor := dir
	for {
		if _, err := os.Lstat(ancestor); err == nil {
			break
		}
		toCreate = append(toCreate, ancestor)
		parent, ok := parentPath(ancestor)
		if !ok {
			break
		}
		ancestor = parent
	}
	for i := len(toCreate) - 1; i >= 0; i-- {
		if parent, ok := parentPath(toCreate[i]); ok {
			if message, inside := validateInsideDst(destDir, parent); !inside {
				return errors.New(message)
			}
		}
		if err := os.MkdirAll(toCreate[i], 0o777); err != nil {
			return err
		}
	}
	return nil
}

func canonicalize(path string) (string, error) {
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", err
	}
	return filepath.Abs(resolved)
}

func validateInsideDst(destDir, path string) (string, bool) {
	canonParent, err := canonicalize(path)
	if err != nil {
		return sock.OSErrorText(err) + " while canonicalizing " + path, false
	}
	canonTarget, err := canonicalize(destDir)
	if err != nil {
		return sock.OSErrorText(err) + " while canonicalizing " + destDir, false
	}
	if canonParent != canonTarget && !strings.HasPrefix(canonParent, strings.TrimSuffix(canonTarget, "/")+"/") {
		return "trying to unpack outside of destination path: " + canonTarget, false
	}
	return "", true
}

func unpackDir(_ io.Reader, header *tar.Header, dst string) error {
	if err := os.Mkdir(dst, 0o777); err != nil {
		info, statErr := os.Lstat(dst)
		if !errors.Is(err, fs.ErrExist) || statErr != nil || !info.IsDir() {
			return err
		}
	}
	return os.Chmod(dst, fs.FileMode(header.Mode&0o777))
}

func openNew(dst string) (*os.File, error) {
	return os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o666)
}

func unpackFile(reader io.Reader, header *tar.Header, dst string) error {
	file, err := openNew(dst)
	if errors.Is(err, fs.ErrExist) {
		if removeErr := os.Remove(dst); removeErr != nil && !errors.Is(removeErr, fs.ErrNotExist) {
			return removeErr
		}
		file, err = openNew(dst)
	}
	if err != nil {
		return err
	}
	defer file.Close()
	written, err := io.Copy(file, reader)
	if err != nil {
		return err
	}
	if written != header.Size {
		return errors.New("failed to write entire file")
	}
	mtime := header.ModTime.Unix()
	if mtime == 0 {
		mtime = 1
	}
	stamp := time.Unix(mtime, 0)
	if err := os.Chtimes(dst, stamp, stamp); err != nil {
		return err
	}
	return file.Chmod(fs.FileMode(header.Mode & 0o777))
}
