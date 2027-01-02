# Runs a command on a terminal, answers its one question and prints everything it showed.
import os, pty, sys

answer, argv = sys.argv[1], sys.argv[2:]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(argv[0], argv)
seen, sent = b"", False
while True:
    try:
        data = os.read(fd, 4096)
    except OSError:
        break
    if not data:
        break
    seen += data
    sys.stdout.write(data.decode("utf-8", "replace"))
    sys.stdout.flush()
    if not sent and (b"Add it?" in seen or b"Apply this change" in seen):
        os.write(fd, (answer + "\r").encode())
        sent = True
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
