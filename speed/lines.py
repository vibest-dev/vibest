# A program that writes 50,000 lines once the app looks at it, and then waits.
import os, signal, sys, time
time.sleep(float(sys.argv[1]))
out = os.fdopen(1, "wb", buffering=1 << 16, closefd=False)
for n in range(50000):
    out.write(b"\x1b[3%dm%06d\x1b[0m  the quick brown fox jumps over the lazy dog, src/server/routes.ts:%d\r\n" % (n % 6 + 1, n, n % 977))
out.flush()
signal.pause()
