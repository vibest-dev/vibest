"""What the client is played with: made-up projects and agents. python3 data.py light > fixture.json"""
import json
import sys

ENV = "00000000-0000-4000-8000-000000000001"
NOW = 1_800_000_000_000
MINUTE = 60_000


def an(kind, number):
    return f"{kind}_{number:012x}FixtureFixture"


# A project: its name, and its agents as (title, harness, status). The first of a project is the oldest.
SHOP = [
    ("Plan the summer sale", "claude", "idle"),
    ("Fix the retry test", "pi", "working"),
    ("Which card do we accept?", "claude", "blocked"),
    ("检查购物车 Check the cart", "grok", "done"),
    ("Write the release notes for the shop and everything that came with it", "agy", "idle"),
]
DOCS = [("Rewrite the first page", "claude", "working"), ("Check every link", "pi", "done"), ("Pictures for the guide", "agy", "idle")]
NOTES = [("Sort the notes of May", "pi", "idle")]
MARKET = [(f"Stall {n:03}", ("pi", "claude", "grok", "agy")[n % 4], ("idle", "done", "idle", "working")[n % 4]) for n in range(1, 101)]
PROJECTS = [("shop", SHOP), ("docs", DOCS), ("notes", NOTES), ("market", MARKET)]


def fixture(theme):
    projects, sessions, statuses, terminals, asks = [], [], [], {}, []
    for place, (name, agents) in enumerate(PROJECTS, 1):
        project = an("prj", place)
        folder = f"/Users/me/code/{name}"
        projects.append({"projectId": project, "directory": folder, "archivedAt": None,
                         "repositories": [{"path": folder, "identity": f"github.com/me/{name}"}]})
        for title, harness, status in agents:
            number = len(sessions) + 1
            session = an("ses", number)
            at = NOW - (200 - number) * MINUTE
            sessions.append({
                "environmentId": ENV, "sessionId": session, "projectId": project, "parentSessionId": None, "title": title,
                "agent": "general", "harness": harness, "provider": None, "model": None, "runtime": "hc", "directory": folder,
                "terminal": {"runtime": "hc", "target": {"address": f"t{number}"}}, "to": [], "task": None, "execution": None,
                "state": "running", "createdAt": at, "activeAt": at,
            })
            statuses.append({"environmentId": ENV, "sessionId": session, "status": status,
                             "git": {"type": "known", "branch": "main", "pushed": True, "saved": True, "why": ""}})
            terminals[f"t{number}"] = f"\x1b[1m> {title}\x1b[0m\r\n\r\nI look at the files first.\r\n"
            if status == "blocked":
                asks.append({"attentionId": an("att", 1), "projectId": project, "sessionId": session, "issueId": None,
                             "summary": title, "ui": None, "createdAt": at, "updatedAt": at, "resolvedAt": None})
    terminals["t900"] = "$ node server.js\r\nready\r\n"
    return {
        "settings": {"colorMode": theme},
        "steps": [
            {"inventory": {"environmentId": ENV, "data": []}},
            {"event": {"type": "server.connected", "data": {"stream": "s1"}, "eventId": an("evt", 1), "createdAt": 1,
                       "environmentId": ENV}, "now": NOW},
            {"lists": {"environmentId": ENV, "projects": projects, "sessions": sessions, "statuses": statuses, "localKind": "laptop",
                       "harnesses": [{"harnessId": one, "binary": one, "status": {"type": "available"}, "listing": {"type": "pending"}}
                                     for one in ("claude", "pi", "agy", "grok")]}},
        ],
        "attention": {ENV: asks},
        "core": [{
            "address": "t900", "state": "live", "created_ms": 1, "cwd": "/Users/me/code/shop", "title": "dev server", "pid": 101,
            "foreground": {"pid": 201, "name": "node", "argv": ["node", "server.js"], "cwd": "/Users/me/code/shop"},
            "labels": {"vibest.runtime": "hc", "vibest.project": an("prj", 1)},
        }],
        "terminals": terminals,
    }


if __name__ == "__main__":
    json.dump(fixture(sys.argv[1]), sys.stdout, ensure_ascii=False, indent=1)
