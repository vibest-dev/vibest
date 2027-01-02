import os, pty, select, signal, sys, time

reply, argv = sys.argv[1], sys.argv[2:]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)

out = b""


def drain(seconds):
    global out
    end = time.time() + seconds
    while time.time() < end:
        if select.select([fd], [], [], 0.1)[0]:
            try:
                out += os.read(fd, 65536)
            except OSError:
                return


drain(5)
os.write(fd, reply.encode() + b"\r")
drain(8)
print(out.decode(errors="replace"))
try:
    os.kill(pid, signal.SIGKILL)
except ProcessLookupError:
    pass
