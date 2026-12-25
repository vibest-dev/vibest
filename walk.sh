mkdir -p walk-out
pnpm exec turbo run typecheck lint test --filter=@vibest/mobile --filter=@vibest/app-api --filter=@vibest/web --continue --output-logs=errors-only > walk-out/log.txt 2>&1
code=$?
sed 's/\x1b\[[0-9;]*m//g' walk-out/log.txt | tail -400
exit $code
