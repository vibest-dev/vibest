import { assert, describe, it } from "@effect/vitest"

import { ACCESS, forwarded, HERE, REMOTE_CALLS } from "../src/access.ts"

describe("forwarding to another environment", () => {
  it("every endpoint is forwarded and admits a remote vibestd, except the vibestd process's own and the environment link's", () => {
    assert.deepStrictEqual(Object.fromEntries([...HERE].toSorted(([a], [b]) => a.localeCompare(b))), {
      "debug.heapDump": "process",
      "environment.add": "link",
      "environment.connect": "link",
      "environment.invite": "link",
      "environment.remove": "link",
      "environment.revoke": "link",
      "environment.upgrade": "link",
      "experimental.agent.restart": "process",
      "experimental.codemode.execute": "process",
      "experimental.device.add": "process",
      "experimental.device.list": "process",
      "experimental.device.remove": "process",
      "experimental.device.signIn": "process",
      "experimental.workflow.run": "process",
      "experimental.workflow.submit": "process",
      "hook.executionEnd": "process",
      "hook.guard": "process",
      "hook.state": "process",
      "hook.live": "process",
      "hook.prompt": "process",
      "hook.ready": "process",
      "hook.request": "process",
      "inbox.subscribe": "process",
      "inbox.take": "process",
      "inbox.wait": "process",
      "remote.ack": "link",
      "remote.hello": "link",
      "remote.link": "link",
      "remote.outbox": "link",
      "remote.run": "link",
      "remote.unlink": "link",
      "server.ping": "process",
      "server.stop": "process",
      "server.upgrade": "process",
      "session.attach": "process",
      "session.claim": "process",
      "session.run": "process",
      "web.open": "process",
    })

    for (const method of Object.keys(ACCESS).filter((method) => !HERE.has(method))) {
      assert.isTrue(forwarded(method), method)
      assert.isTrue(REMOTE_CALLS.has(method), method)
    }

    for (const method of HERE.keys()) assert.isFalse(forwarded(method), method)
  })
})
