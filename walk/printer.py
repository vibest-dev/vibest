import os
import sys
import time

os.makedirs("/tmp/draw", exist_ok=True)
count = open("/tmp/draw/printer_lines.txt", "w")
sys.stdout.write("\x1b]7501;state=working\x07")
n = 0
began = time.time()
while True:
    for _ in range(10):
        n += 1
        sys.stdout.write(
            "\x1b[3%dm%s\x1b[0m line %06d of an agent that prints steadily, src/app/page.tsx:%d\r\n"
            % (n % 6 + 1, "+" if n % 3 else "-", n, n % 500)
        )
    sys.stdout.flush()
    count.seek(0)
    count.write("%d\n" % n)
    count.flush()
    time.sleep(max(0.0, began + n / 200.0 - time.time()))
