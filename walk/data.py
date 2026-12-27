"""What the client is played with: made-up projects and agents. python3 data.py light > fixture.json, python3 data.py names > names.txt

The numbers stay: a new agent goes to the end, before the stalls of market.
"""
import json
import sys

ENV = "00000000-0000-4000-8000-000000000001"
MINI = "00000000-0000-4000-8000-000000000002"
NOW = 1_800_000_000_000
MINUTE = 60_000


def an(kind, number):
    return f"{kind}_{number:012x}FixtureFixture"


# Number, project, title, harness, status, and what else is so.
AGENTS = [
    (1, "shop", "Plan the summer sale", "claude", "idle", {}),
    (2, "shop", "Fix the retry test", "pi", "working", {}),
    (3, "shop", "Which card do we accept?", "claude", "blocked", {"needs": "answer"}),
    (4, "shop", "检查购物车 Check the cart", "grok", "done", {}),
    (5, "shop", "Write the release notes for the shop and everything that came with it", "agy", "idle", {}),
    (6, "shop", "Compare the prices", "pi", "working", {"parentSessionId": an("ses", 1), "agent": "helper"}),
    (7, "shop", "Move the pictures", "pi", "idle", {
        "needs": "look",
        "execution": {"executionId": 1, "outcome": "failed", "summary": "The disk is full.", "endedAt": NOW - 9 * MINUTE},
    }),
    (8, "shop", "Try it on the mini", "pi", "idle", {"environmentId": MINI}),
    (9, "docs", "Rewrite the first page", "claude", "working", {}),
    (10, "docs", "Check every link", "pi", "done", {}),
    (11, "docs", "Pictures for the guide", "agy", "idle", {}),
    (12, "notes", "Sort the notes of May", "pi", "idle", {}),
]
HARNESSES = ("pi", "claude", "grok", "agy")
# So many rows as a project has that a person works in all day.
for stall in range(1, 41):
    AGENTS.append((100 + stall, "market", f"Stall {stall:03}", HARNESSES[stall % 4], "idle", {}))
# What a person has after some weeks: one that runs, and many conversations that are over.
AGENTS.append((200, "attic", "What is still open", "pi", "idle", {}))
for old in range(1, 60):
    AGENTS.append((200 + old, "attic", f"Old talk {old:03}", HARNESSES[old % 4], "idle", {"state": "stopped", "terminal": None}))
PROJECTS = {"shop": 1, "docs": 2, "notes": 3, "market": 4, "attic": 5}


def session(number, project, title, harness, rest):
    # The lower the number, the older.
    at = NOW - (300 - number) * MINUTE
    return {
        "environmentId": ENV, "sessionId": an("ses", number), "projectId": an("prj", PROJECTS[project]), "parentSessionId": None,
        "title": title, "agent": "general", "harness": harness, "provider": None, "model": None, "runtime": "hc",
        "directory": f"/Users/me/code/{project}", "terminal": {"runtime": "hc", "target": {"address": f"t{number}"}}, "to": [],
        "task": None, "execution": None, "state": "running", "createdAt": at, "activeAt": at,
    } | rest


def lists(environment, projects, agents):
    shown = [session(number, project, title, harness, rest) for number, project, title, harness, _, rest in agents]
    return {"lists": {
        "environmentId": environment, "localKind": "laptop", "sessions": shown,
        "projects": [{"projectId": an("prj", number), "directory": f"/Users/me/code/{name}", "archivedAt": None,
                      "repositories": [{"path": f"/Users/me/code/{name}", "identity": f"github.com/me/{name}"}]} for name, number in projects],
        "statuses": [{"environmentId": environment, "sessionId": an("ses", number), "status": status,
                      "git": {"type": "known", "branch": "main", "pushed": True, "saved": True, "why": ""}}
                     for number, _, _, _, status, rest in agents if rest.get("state") != "stopped"],
        "harnesses": [{"harnessId": one, "binary": one, "status": {"type": "available"}, "listing": {"type": "pending"}} for one in HARNESSES],
    }}


def connected(environment, number):
    event = {"type": "server.connected", "data": {"stream": f"s{number}"}, "eventId": an("evt", number), "createdAt": number}
    return {"event": event | {"environmentId": environment}, "now": NOW}


def terminal(address, title, program, argv):
    return {
        "address": address, "state": "live", "created_ms": 1, "cwd": "/Users/me/code/shop", "title": title, "pid": 101,
        "foreground": {"pid": 201, "name": program, "argv": argv, "cwd": "/Users/me/code/shop"},
        "labels": {"vibest.runtime": "hc", "vibest.project": an("prj", 1)},
    }


def chat():
    """The conversation of the agent that asks: answers to the client's calls, and what an answer of the person changes."""
    one, at = an("ses", 3), NOW - 20 * MINUTE
    path = f"/api/experimental/session/{one}"
    listed = lambda *data: {"data": list(data), "cursor": {}}
    meta = {"harness": "claude", "executionId": 1}
    says = "Two of the cards could work from Monday.\n\nVisa costs less, and Maestro is what most people here have.\n\n```sh\nshop cards add visa\nshop cards test\n```"
    question = {
        "id": "req_1", "title": "Questions", "metadata": {"kind": "question"}, "facts": [],
        "fields": [{"key": "q0", "type": "string", "description": "Which card do we accept first?", "required": True, "custom": True,
                    "options": [{"value": word, "label": word} for word in ("Visa", "Maestro")]}],
    }
    event = lambda number, kind, data: {"type": kind, "data": data, "eventId": an("evt", number), "createdAt": NOW, "environmentId": ENV}
    status = {"environmentId": ENV, "sessionId": one, "status": "working", "git": None}
    return {
        "answers": {
            f"GET {path}/message": listed(
                {"id": "c1:2", "role": "assistant", "metadata": meta | {"time": at + 9_000}, "parts": [{"type": "text", "text": says}]},
                {"id": "c1:1", "role": "user", "metadata": meta | {"time": at}, "parts": [{"type": "text", "text": "Take cards at the till."}]},
            ),
            f"GET {path}/inbox": listed(), f"GET {path}/permission": listed(), f"GET {path}/form": listed(question),
            f"GET {path}/context/usage": {"data": {"window": {"measured": 84_300, "limit": 200_000}}},
            f"POST {path}/form/req_1/reply": {},
        },
        "after": {f"POST {path}/form/req_1/reply": [
            {"answers": {f"GET {path}/form": listed()}},
            event(901, "form.replied", {"sessionId": one, "formId": "req_1", "answer": {"q0": "Maestro"}}),
            event(902, "session.status", {"status": status}),
        ]},
    }


def fixture(theme):
    here = [one for one in AGENTS if "environmentId" not in one[5]]
    there = [one for one in AGENTS if one[5].get("environmentId") == MINI]
    asked = {"attentionId": an("att", 1), "projectId": an("prj", 1), "sessionId": an("ses", 3), "issueId": None,
             "summary": "Which card do we accept?", "ui": None, "createdAt": NOW - 20 * MINUTE, "updatedAt": NOW - 20 * MINUTE,
             "resolvedAt": None}
    mini = {"name": "mac-mini", "environmentId": MINI, "target": {"type": "ssh", "destination": "mac-mini"}, "status": "connected",
            "here": [{"runtime": "hc", "visible": True, "as": "mini-hc"}]}
    wrote = {f"t{number}": f"\x1b[1m> {title}\x1b[0m\r\n\r\nI look at the files first.\r\n" for number, _, title, *_ in AGENTS}
    return {
        "settings": {"colorMode": theme},
        "steps": [
            {"inventory": {"environmentId": ENV, "data": [mini]}},
            connected(ENV, 1),
            lists(ENV, PROJECTS.items(), here) | {"now": NOW},
            connected(MINI, 2),
            # The same repository on the other computer: a second member of the project shop.
            lists(MINI, [("shop", 1)], there) | {"now": NOW},
        ],
        "attention": {ENV: [asked]},
        "core": [terminal("t900", "dev server", "node", ["node", "server.js"]), terminal("t901", "zsh", "zsh", ["-zsh"])],
        "terminals": wrote | {"t900": "$ node server.js\r\nready\r\n", "t901": "shop % "},
    } | chat()


def names():
    """What stands between { and } in a key, and what it means."""
    known = {title: f"session:{rest.get('environmentId', ENV)}:{an('ses', number)}" for number, _, title, _, _, rest in AGENTS}
    return known | {"dev server": f"terminal:{ENV}/t900", "shell": f"terminal:{ENV}/t901"}


if __name__ == "__main__":
    if sys.argv[1] == "names":
        print("\n".join(f"{{{name}}}  {key}" for name, key in names().items()))
    else:
        json.dump(fixture(sys.argv[1]), sys.stdout, ensure_ascii=False, indent=1)
