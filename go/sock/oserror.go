package sock

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"strconv"
	"syscall"
)

func ErrnoOf(err error) (syscall.Errno, bool) {
	var errno syscall.Errno
	if errors.As(err, &errno) {
		return errno, true
	}
	return 0, false
}

func OSErrorText(err error) string {
	if errno, ok := ErrnoOf(err); ok {
		return RustErrnoText(errno)
	}
	if errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, io.EOF) {
		return "failed to fill whole buffer"
	}
	var pathErr *fs.PathError
	if errors.As(err, &pathErr) {
		return pathErr.Err.Error()
	}
	return err.Error()
}

func RustErrnoText(errno syscall.Errno) string {
	text := errno.Error()
	if text != "" && text[0] >= 'a' && text[0] <= 'z' {
		text = string(text[0]-'a'+'A') + text[1:]
	}
	return text + " (os error " + strconv.Itoa(int(errno)) + ")"
}

func IsNotExist(err error) bool {
	return errors.Is(err, os.ErrNotExist)
}
