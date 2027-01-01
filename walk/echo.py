# A terminal with 50,000 lines of history that gives a block another colour with every letter, and notes when it had it.
import os, signal, sys, time, tty

lines = int(sys.argv[1]) if len(sys.argv) > 1 else 50000
out = os.fdopen(1, "wb", buffering=1 << 16, closefd=False)
for n in range(lines):
    out.write(
        b"\x1b[3%dm%06d\x1b[0m  the quick brown fox jumps over the lazy dog, src/server/routes.ts:%d\r\n"
        % (n % 6 + 1, n, n % 977)
    )
out.flush()
tty.setraw(0)


def resized(*_):
    os.write(1, b"\x1b[2J")
    block()


COLOURS = [b"255;0;0", b"0;255;0", b"0;0;255", b"255;255;0", b"255;0;255", b"0;255;255"]
n = 0


def block():
    os.write(
        1,
        b"\x1b[?25l\x1b[H\x1b[48;2;%sm" % COLOURS[n % 6] + b"\r\n".join([b" " * 12] * 4) + b"\x1b[0m",
    )


resized()
signal.signal(signal.SIGWINCH, resized)
os.makedirs("/tmp/speed", exist_ok=True)
log = open("/tmp/speed/heard.txt", "a", buffering=1)
while True:
    data = os.read(0, 4096)
    if not data:
        break
    for _ in range(data.count(b"a")):
        log.write("%.4f\n" % time.time())
        n += 1
        block()
