# A conversation of a thousand messages, for measure.rs: python3 fixture.py chat.json > out.json
import base64, json, struct, sys, zlib

ID = "ses_2ab7c0315001Qm4RtY8uIoPaSd"
CHAT = "GET /api/experimental/session/" + ID + "/transcript"
TURNS, PICTURES, START = 500, 60, 1799900000000


def png(n, wide=1600, high=1000):
    line = b"\0" + bytes([(n * 37) % 256, (n * 91) % 256, (n * 13) % 256]) * wide
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    head = struct.pack(">IIBBBBB", wide, high, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(line * high)) + chunk(b"IEND", b"")


def step(n, at, tool, kind, title):
    about = {"ref": f"s{n}{kind}", "size": 900, "title": title, "kind": kind, "startedAt": at, "endedAt": at + 1500}
    return {"type": "dynamic-tool", "toolName": tool, "toolCallId": f"toolu_{n}_{kind}", "input": None,
            "state": "output-available", "output": None, "callProviderMetadata": {"vibest": about}}


fixture = json.load(open(sys.argv[1]))
answers, messages, turns = fixture["answers"], [], []
for n in range(1, TURNS + 1):
    at, runs = START + n * 100000, n == TURNS
    asked = f"Message {n}: the retry waits for too long when the server answers late. Please look at it."
    parts = [{"type": "text", "text": asked}]
    if n % (TURNS // PICTURES) == 0:
        file = {"type": "file", "mediaType": "image/png", "filename": f"screen-{n}.png", "url": "",
                "providerMetadata": {"vibest": {"ref": f"p{n}", "size": 5000}}}
        parts.append(file)
        whole = dict(file, url="data:image/png;base64," + base64.b64encode(png(n)).decode())
        answers[f"{CHAT}?part=p{n}"] = {"part": whole}
    about = {"harness": "claude", "executionId": n}
    messages.append({"id": f"u{n}", "role": "user", "metadata": dict(about, time=at), "parts": parts})
    said = [{"type": "text", "text": "I look at the test first, then at the place that waits."},
            step(n, at + 1000, "Read", "read", f"src/retry-{n}.ts"), step(n, at + 3000, "Bash", "command", "Run the tests")]
    if not runs:
        said += [step(n, at + 5000, "Edit", "edit", f"src/retry-{n}.ts"),
                 {"type": "text", "text": f"The wait of case {n} was in **seconds**, not in milliseconds:\n\n"
                  "- the first try waits for 200 ms\n- the second for 400 ms\n\n`pnpm test retry` passes. " + "It holds for late answers too. " * 6}]
    messages.append({"id": f"a{n}", "role": "assistant", "metadata": dict(about, time=at + 900), "parts": said})
    turns.append({"executionId": n, "allocatedAt": at, "endedAt": None if runs else at + 9000,
                  "outcome": None if runs else "completed", "failure": None, "files": [], "commands": {"total": 1, "failed": 0}})
after = f"u{TURNS}"
page = {"messages": messages, "turns": turns, "waiting": [], "cursor": {"before": None, "after": after}, "replaced": False}
answers[CHAT] = page
answers[f"{CHAT}?after={after}"] = dict(page, messages=messages[-2:], turns=turns[-1:])
json.dump(fixture, sys.stdout)
