package cli

import (
	"syscall"
	"time"
)

func selectReadable(fd int, timeout time.Duration) (bool, error) {
	var set syscall.FdSet
	set.Bits[fd/32] |= 1 << (uint(fd) % 32)
	tv := syscall.NsecToTimeval(timeout.Nanoseconds())
	if err := syscall.Select(fd+1, &set, nil, nil, &tv); err != nil {
		return false, err
	}
	return set.Bits[fd/32]&(1<<(uint(fd)%32)) != 0, nil
}
