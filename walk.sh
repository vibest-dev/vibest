mkdir -p walk-out
( cd packages/a2ui && bun -e 'import { compile } from "./src/compile.ts"; import { SPEC_ASK, BACKUP_ASK } from "../app-api/src/demo-asks.ts"; for (const a of [SPEC_ASK, BACKUP_ASK]) console.log(JSON.stringify(compile(a.source)))' ) > walk-out/messages.txt 2>&1
pnpm exec turbo run typecheck lint test --filter=@vibest/mobile --filter=@vibest/app-api --filter=@vibest/state --filter=@vibest/a2ui --filter=vibest-herdr-app-layout --filter=@vibest/web --continue --output-logs=errors-only > walk-out/log.txt 2>&1
code=$?
sed 's/\x1b\[[0-9;]*m//g' walk-out/log.txt | tail -200
exit $code
