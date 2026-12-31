#!/usr/bin/env bash
# Enables plain HTTP inside WKWebView only (NSAllowsArbitraryLoadsInWebContent) on a packaged Vibest.app Info.plist.
set -euo pipefail

[ $# -eq 1 ] || { echo "usage: bash scripts/patch-info-plist.sh <Info.plist>" >&2; exit 2; }
plist=$1
[ -f "$plist" ] || { echo "patch-info-plist.sh: not found: $plist" >&2; exit 1; }

/usr/libexec/PlistBuddy -c 'Delete :NSAppTransportSecurity' "$plist" >/dev/null 2>&1 || true
/usr/libexec/PlistBuddy -c 'Add :NSAppTransportSecurity dict' "$plist"
/usr/libexec/PlistBuddy -c 'Add :NSAppTransportSecurity:NSAllowsArbitraryLoadsInWebContent bool true' "$plist"

plutil -lint "$plist" >/dev/null
got=$(/usr/libexec/PlistBuddy -c 'Print :NSAppTransportSecurity:NSAllowsArbitraryLoadsInWebContent' "$plist")
[ "$got" = "true" ] || { echo "patch-info-plist.sh: expected NSAllowsArbitraryLoadsInWebContent=true, got '$got'" >&2; exit 1; }
if /usr/libexec/PlistBuddy -c 'Print :NSAppTransportSecurity:NSAllowsArbitraryLoads' "$plist" >/dev/null 2>&1; then
  echo "patch-info-plist.sh: NSAllowsArbitraryLoads must not be set" >&2
  exit 1
fi
