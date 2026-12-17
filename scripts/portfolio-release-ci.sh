#!/usr/bin/env bash
set -euo pipefail
umask 077

phase="preflight"
private=""
owns_workspace=0
cleanup() {
  local rc=$?
  if (( rc )); then
    if [[ -n "$private" && -f "$private/failure.json" ]] &&
        node scripts/portfolio-release-ci.mjs diagnostic "$rc" >&2 2>/dev/null; then
      :
    else
      printf 'Crafted release failed: stage=%s reason=COMMAND_FAILED exit=%s. If publication may have started, check the live site before retrying.\n' "$phase" "$rc" >&2
    fi
  fi
  if [[ "$owns_workspace" == 1 ]]; then rm -rf -- backups .portfolio-release; fi
  if [[ -n "$private" ]]; then rm -rf -- "$private"; fi
}
trap cleanup EXIT

node scripts/portfolio-release-ci.mjs validate >/dev/null 2>&1
[[ -n "$CLOUDFLARE_API_TOKEN" && -d "$RUNNER_TEMP" && ! -e backups && ! -L backups &&
  ! -e .portfolio-release && ! -L .portfolio-release ]]
owns_workspace=1
private="$(mktemp -d "$RUNNER_TEMP/crafted-release.XXXXXXXX" 2>/dev/null)"
export CRAFTED_DIAGNOSTIC_DIR="$private"
wrangler=node_modules/.bin/wrangler
export CRAFTED_RELEASE_NO_EXTERNAL_MEDIA=1

phase="d1-preflight"
node scripts/portfolio-release-ci.mjs target >"$private/cloudflare.log" 2>&1
phase="kv-preflight"
"$wrangler" kv key list --binding CACHE --remote --prefix work-sections- >"$private/kv.json" 2>>"$private/cloudflare.log"
phase="deployment-preflight"
predecessor="$(node scripts/portfolio-release-ci.mjs deployment 2>>"$private/cloudflare.log")"
phase="bookmark-preflight"
recovery_time="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
bookmark="$(node scripts/portfolio-release-ci.mjs bookmark "$recovery_time" 2>>"$private/cloudflare.log")"

if [[ "$CRAFTED_RELEASE_MODE" == check-setup ]]; then
  printf 'Verified read-only Crafted target access and D1 Time Travel. No export, storage upload, or deployment.\n'
  exit 0
fi
[[ "$CRAFTED_RELEASE_MODE" == release ]]

phase="backup-prepare"
npm run release:prepare >"$private/prepare.log" 2>&1
phase="backup-receipt"
backup="$(node scripts/portfolio-release-ci.mjs backup-directory 2>>"$private/prepare.log")"
[[ -d "$backup" && ! -L "$backup" ]]
node --input-type=module - "$recovery_time" "$bookmark" "$predecessor"  >"$private/receipt.log" 2>&1 <<'JS'
import {readFileSync, writeFileSync} from 'node:fs';
import {assertReceipt} from './scripts/portfolio-release-ci.mjs';
const [recoveryTime, bookmark, predecessor] = process.argv.slice(2);
const state = JSON.parse(readFileSync('.portfolio-release/prepared.json', 'utf8'));
const receipt = {reviewedSha: process.env.REVIEWED_SHA, gitTree: state.tree,
  manifestSha: state.backupSha256, recoveryTime, bookmark, predecessor};
assertReceipt(receipt, state, process.env, predecessor, bookmark);
writeFileSync('.portfolio-release/ci-backup.json', JSON.stringify(receipt) + '\n', {mode: 0o600});
JS
printf 'Native export restored and verified locally. D1 Time Travel recovery timestamp: %s (UTC).\n' "$recovery_time"

phase="ship-entrypoint"
npm run ship >"$private/ship.log" 2>&1
phase="verify-entrypoint"
npm run release:verify >"$private/verify.log" 2>&1
printf 'Published and verified: https://adpena.com/ (reviewed commit %s).\n' "$REVIEWED_SHA"
