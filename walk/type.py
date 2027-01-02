import os, pty, select, signal, sys, time

keys = {"esc": b"\x1b", "enter": b"\r", "ctrl+u": b"\x15"}
kind, value, argv = sys.argv[1], sys.argv[2], sys.argv[3:]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)


def drain(seconds):
    end = time.time() + seconds
    while time.time() < end:
        if select.select([fd], [], [], 0.1)[0]:
            os.read(fd, 65536)


drain(3)
os.write(fd, keys[value] if kind == "key" else value.encode())
drain(1)
if kind == "text":
    os.write(fd, keys["enter"])
drain(2)
os.kill(pid, signal.SIGKILL)
