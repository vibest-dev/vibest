# A program that writes 50,000 lines once the app looks at it, and then waits.
import os, signal, sys, time
time.sleep(float(sys.argv[1]))
out = os.fdopen(1, "wb", buffering=1 << 16, closefd=False)
for n in range(50000):
    # The number again and again, so that every part of a row changes when the rows move.
    out.write(b"\x1b[3%dm%s\x1b[0m\r\n" % (n % 6 + 1, b"  ".join([b"%06d" % n] * 12)))
out.flush()
signal.pause()
