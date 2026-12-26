#!/usr/bin/env bash
# The part that does not wait for the repository: Maestro, and simulators that start while the app is built.
set -euo pipefail
version=2.14.0 sha=8ec4d45b57d8fe1cabac5063fba93fe8badd1b0768a01918be2c192b28b96500
curl -fsSL -o "$RUNNER_TEMP/maestro.zip" "https://github.com/mobile-dev-inc/maestro/releases/download/cli-$version/maestro.zip"
echo "$sha  $RUNNER_TEMP/maestro.zip" | shasum -a 256 -c -
unzip -q "$RUNNER_TEMP/maestro.zip" -d "$RUNNER_TEMP/maestro-cli"
echo "$RUNNER_TEMP/maestro-cli/maestro/bin" >> "$GITHUB_PATH"
