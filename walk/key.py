import os, pty, select, signal, sys, time

keys, argv = sys.argv[1], sys.argv[2:]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)


def drain(seconds):
    end = time.time() + seconds
    while time.time() < end:
        if select.select([fd], [], [], 0.1)[0]:
            os.read(fd, 65536)


drain(3)
os.write(fd, keys.encode())
drain(2)
os.kill(pid, signal.SIGKILL)
