# An agent that works: about 200 lines a second, and it says so to herdr-core. Its lines are counted in a file.
import os, sys, time

os.makedirs("/tmp/speed/lines", exist_ok=True)
count = open("/tmp/speed/lines/%d" % os.getpid(), "w")
sys.stdout.write("\x1b]7501;state=working\x07")
n, began = 0, time.time()
while True:
    for _ in range(10):
        n += 1
        sys.stdout.write(
            "\x1b[3%dm%s\x1b[0m line %d of an agent that prints, src/app/page.tsx:%d\r\n"
            % (n % 6 + 1, "+" if n % 3 else "-", n, n % 500)
        )
    sys.stdout.flush()
    count.seek(0)
    count.write("%d\n" % n)
    count.flush()
    time.sleep(max(0, began + n / 200 - time.time()))
