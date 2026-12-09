package cli

import (
	"syscall"
	"unsafe"
)

func getTermios(fd uintptr) (syscall.Termios, bool) {
	var termios syscall.Termios
	_, _, errno := syscall.Syscall(syscall.SYS_IOCTL, fd, syscall.TIOCGETA, uintptr(unsafe.Pointer(&termios)))
	return termios, errno == 0
}

func setTermios(fd uintptr, termios *syscall.Termios) {
	_, _, _ = syscall.Syscall(syscall.SYS_IOCTL, fd, syscall.TIOCSETA, uintptr(unsafe.Pointer(termios)))
}
