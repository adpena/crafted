#!/usr/bin/env bash
set -euo pipefail
umask 077

phase="preflight"
private=""
backup=""
cleanup() {
  local rc=$?
  if (( rc )); then
    printf 'Crafted release stopped at %s. If publication was attempted, check the live site before retrying.\n' "$phase" >&2
  fi
  if [[ -n "$backup" ]]; then rm -rf -- "$backup"; fi
  if [[ -n "$private" ]]; then rm -rf -- "$private"; fi
}
trap cleanup EXIT

node scripts/portfolio-release-ci.mjs validate
[[ -n "$CLOUDFLARE_API_TOKEN" && -n "$AWS_ACCESS_KEY_ID" && -n "$AWS_SECRET_ACCESS_KEY" && -d "$RUNNER_TEMP" ]]
mkdir -m 0700 -- "$RUNNER_TEMP/crafted-release-backup"
private="$RUNNER_TEMP/crafted-release-backup"
wrangler=node_modules/.bin/wrangler
endpoint="https://$CLOUDFLARE_ACCOUNT_ID.r2.cloudflarestorage.com"
aws_r2=(aws --endpoint-url "$endpoint" s3api)

phase="private backup bucket checks"
node scripts/portfolio-release-ci.mjs backup-settings >"$private/settings.log" 2>&1
"${aws_r2[@]}" head-bucket --bucket "$CRAFTED_BACKUP_BUCKET" >"$private/r2.log" 2>&1
# Validate the public recovery recipient before reading production data.
printf 'Crafted backup preflight\n' | age -r "$CRAFTED_BACKUP_AGE_RECIPIENT" -o "$private/preflight.age"

phase="Cloudflare target check"
"$wrangler" d1 info crafted --json >"$private/d1.json" 2>"$private/cloudflare.log"
"$wrangler" kv key list --binding CACHE --remote --prefix work-sections- >"$private/kv.json" 2>>"$private/cloudflare.log"
predecessor="$(node scripts/portfolio-release-ci.mjs deployment 2>>"$private/cloudflare.log")"
node --input-type=module - "$private/d1.json" <<'JS'
import {readFileSync} from 'node:fs';
const db = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (db.uuid !== '54c69d85-aa2f-403d-93ba-40fb36b05c37') {
  throw new Error('The D1 target is not the Crafted production database.');
}
JS

if [[ "$CRAFTED_RELEASE_MODE" == check-setup ]]; then
  printf 'Verified read-only Crafted target access, private backup settings and recovery recipient. No database export or deployment.\n'
  exit 0
fi
[[ "$CRAFTED_RELEASE_MODE" == release ]]

phase="native verified backup"
npm run release:prepare >"$private/prepare.log" 2>&1
backup="$(node scripts/portfolio-release-ci.mjs backup-directory)"
[[ -d "$backup" && ! -L "$backup" ]]
archive="$private/backup.tar.gz.age"
tar -czf - -C "$(dirname "$backup")" -- "$(basename "$backup")" |
  age -r "$CRAFTED_BACKUP_AGE_RECIPIENT" -o "$archive"
archive_sha="$(sha256sum "$archive" | cut -d ' ' -f 1)"
key="crafted/$REVIEWED_SHA/$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.tar.gz.age"

phase="encrypted backup upload and readback"
"${aws_r2[@]}" put-object --bucket "$CRAFTED_BACKUP_BUCKET" --key "$key" --body "$archive" \
  --if-none-match '*' --metadata "sha256=$archive_sha" >"$private/put.json" 2>>"$private/r2.log"
etag="$(jq -er '.ETag | select(type == "string" and length > 0)' "$private/put.json")"
"${aws_r2[@]}" get-object --bucket "$CRAFTED_BACKUP_BUCKET" --key "$key" --if-match "$etag" \
  "$private/readback.tar.gz.age" >"$private/get.json" 2>>"$private/r2.log"
readback_sha="$(sha256sum "$private/readback.tar.gz.age" | cut -d ' ' -f 1)"
node --input-type=module - "$private" "$archive_sha" "$readback_sha" "$key" "$predecessor" <<'JS'
import {readFileSync, writeFileSync} from 'node:fs';
import {assertStoredBackup, assertReceipt} from './scripts/portfolio-release-ci.mjs';
const [dir, archiveSha, downloadedSha, key, predecessor] = process.argv.slice(2);
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const put = read(dir + '/put.json');
const get = read(dir + '/get.json');
const state = read('.portfolio-release/prepared.json');
assertStoredBackup(put, get, archiveSha, downloadedSha);
const receipt = {reviewedSha: process.env.REVIEWED_SHA, gitTree: state.tree, manifestSha: state.backupSha256,
  archiveSha, bucket: process.env.CRAFTED_BACKUP_BUCKET, key, etag: put.ETag,
  recipient: process.env.CRAFTED_BACKUP_AGE_RECIPIENT, predecessor};
assertReceipt(receipt, state, process.env, predecessor, archiveSha);
writeFileSync('.portfolio-release/ci-backup.json', JSON.stringify(receipt) + '\n', {mode: 0o600});
JS
printf 'Preserved a verified encrypted backup for %s (run %s, attempt %s).\n' "$REVIEWED_SHA" "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT"

phase="guarded publication and post-deployment checks"
npm run ship >"$private/ship.log" 2>&1
phase="independent live verification"
npm run release:verify >"$private/verify.log" 2>&1
printf 'Published and verified: https://adpena.com/ (reviewed commit %s).\n' "$REVIEWED_SHA"
