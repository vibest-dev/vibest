package update

import "os"

var LibDirs = []string{"/lib", "/usr/lib", "/usr/local/lib"}

const MuslRuntimeFix = "apk add libstdc++ libgcc"

func (t PlatformTarget) LacksCxxRuntime(libDirs []string) bool {
	if t.Libc != Musl {
		return false
	}
	for _, lib := range []string{"libstdc++.so.6", "libgcc_s.so.1"} {
		if !existsIn(libDirs, lib) {
			return true
		}
	}
	return false
}

func existsIn(dirs []string, name string) bool {
	for _, dir := range dirs {
		if _, err := os.Stat(joinPath(dir, name)); err == nil {
			return true
		}
	}
	return false
}
