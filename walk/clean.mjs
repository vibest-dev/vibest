// Acts 6 and 8: a new computer: install the packed 0.0.8 in an empty home, first start in a Git project, first answer.
import fs from "node:fs"
import { brief, check, cmd, end, firstStart, HOME, install, mainOf, say, settled, terminal, title } from "./lib.mjs"

const shop = HOME + "/shop"
const FIRST = process.env.FIRST ?? "claude"
title("act 6: install 0.0.8")
check("nothing of vibest is here", !fs.existsSync(HOME + "/.vibest") && !fs.existsSync(HOME + "/.local/bin/vibest") && !fs.existsSync(HOME + "/.local/bin/hc"))
install("0.0.8")
check("it is 0.0.8", cmd("vibest --version").out.trim() === "vibest v0.0.8")
title("act 6: vibest, for the first time")
const one = terminal("first", shop)
await firstStart(one, FIRST)
await one.type("Say hello from the kitchen.")
await one.wait("the first answer", /Hello from the kitchen/)
one.shot("first-answer")
await settled(mainOf(shop).sessionId, shop)
say(brief(mainOf(shop)))
title("act 6: the second start, in another terminal")
const two = terminal("second", shop)
await two.type("vibest")
await two.through([[/Agent for this session/, "Enter"]], { claude: /Claude Code[\s\S]*❯/ }[FIRST] ?? /local/i, 60000)
two.shot("second-start")
title("act 8: vibest doctor on the new computer")
cmd("vibest doctor", { cwd: shop })
title("vibest upgrade when it is the newest")
cmd("vibest upgrade", { cwd: shop })
end()
