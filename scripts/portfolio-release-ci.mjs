import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const shaPattern = /^[a-f0-9]{40}$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const etagPattern = /^"[a-f0-9]{32}"$/;

export function assertDispatch(env, head, main) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      env.GITHUB_REPOSITORY !== 'adpena/crafted' || env.GITHUB_REF !== 'refs/heads/main' ||
      !['check-setup', 'release'].includes(env.CRAFTED_RELEASE_MODE) ||
      !shaPattern.test(env.REVIEWED_SHA ?? '') ||
      [env.GITHUB_SHA, head, main].some(value => value !== env.REVIEWED_SHA)) {
    throw new Error('Release must be manually dispatched from the exact reviewed adpena/crafted main commit.');
  }
}

export function assertConfig(env) {
  const bucket = env.CRAFTED_BACKUP_BUCKET ?? '';
  if (!/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID ?? '') ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || bucket === 'crafted-media' ||
      !/^age1[0-9a-z]{58}$/.test(env.CRAFTED_BACKUP_AGE_RECIPIENT ?? '') ||
      !/^[1-9]\d*$/.test(env.GITHUB_RUN_ID ?? '') || !/^[1-9]\d*$/.test(env.GITHUB_RUN_ATTEMPT ?? '')) {
    throw new Error('Required Crafted account and private backup configuration is missing or invalid.');
  }
}

export function assertBucket(managed, custom, lock) {
  if (managed.success !== true || managed.result?.enabled !== false ||
      custom.success !== true || !Array.isArray(custom.result?.domains) || custom.result.domains.length !== 0 ||
      lock.success !== true || !Array.isArray(lock.result?.rules) ||
      !lock.result.rules.some(rule => rule.enabled === true && ['', 'crafted/'].includes(rule.prefix) &&
        (rule.condition?.type === 'Indefinite' || (rule.condition?.type === 'Age' &&
          Number.isInteger(rule.condition.maxAgeSeconds) && rule.condition.maxAgeSeconds >= 30 * 24 * 3600)))) {
    throw new Error('Backup bucket must have no public domains and a retention lock of at least 30 days.');
  }
}

export function assertStoredBackup(put, get, ciphertextSha, downloadedSha) {
  if (!sha256Pattern.test(ciphertextSha) || ciphertextSha !== downloadedSha ||
      !etagPattern.test(put.ETag ?? '') || get.ETag !== put.ETag || get.Metadata?.sha256 !== ciphertextSha) {
    throw new Error('Encrypted backup ETag, metadata or downloaded bytes did not verify.');
  }
}

export function deploymentIdentity(active) {
  if (!idPattern.test(active?.id ?? '') || !Number.isFinite(Date.parse(active.created_on)) ||
      !Array.isArray(active.versions) || active.versions.length !== 1 ||
      !idPattern.test(active.versions[0]?.version_id ?? '') || active.versions[0].percentage !== 100) {
    throw new Error('Cannot establish a single 100% active Crafted deployment.');
  }
  return active.id;
}

export function assertReceipt(receipt, state, env, predecessor, archiveSha) {
  const key = 'crafted/' + env.REVIEWED_SHA + '/' + env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT + '.tar.gz.age';
  if (receipt.reviewedSha !== env.REVIEWED_SHA || state.commit !== env.REVIEWED_SHA ||
      receipt.gitTree !== state.tree || receipt.manifestSha !== state.backupSha256 ||
      !sha256Pattern.test(receipt.archiveSha ?? '') || archiveSha !== receipt.archiveSha ||
      receipt.bucket !== env.CRAFTED_BACKUP_BUCKET || !etagPattern.test(receipt.etag ?? '') ||
      receipt.recipient !== env.CRAFTED_BACKUP_AGE_RECIPIENT || receipt.key !== key ||
      !idPattern.test(receipt.predecessor ?? '') || receipt.predecessor !== predecessor) {
    throw new Error('Verified backup, reviewed revision or live Cloudflare predecessor changed.');
  }
}

const run = (file, args) => execFileSync(file, args, {
  cwd: root, encoding: 'utf8', timeout: 35_000, stdio: ['ignore', 'pipe', 'pipe'],
});
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const currentDeployment = () => deploymentIdentity(JSON.parse(run(
  resolve(root, 'node_modules/.bin/wrangler'), ['deployments', 'status', '--json']
)));
const checkMain = (env) => assertDispatch(env, run('git', ['rev-parse', 'HEAD']).trim(),
  run('git', ['ls-remote', '--exit-code', 'https://github.com/adpena/crafted.git', 'refs/heads/main']).trim().split(/\s+/)[0]);

async function verifyPrivateR2(env) {
  assertConfig(env);
  if (!env.CLOUDFLARE_API_TOKEN) throw new Error('Scoped release credential is missing.');
  const target = 'https://api.cloudflare.com/client/v4/accounts/' + env.CLOUDFLARE_ACCOUNT_ID +
    '/r2/buckets/' + env.CRAFTED_BACKUP_BUCKET;
  const settings = await Promise.all(['/domains/managed', '/domains/custom', '/lock'].map(async path => {
    const response = await fetch(target + path, {
      headers: { Authorization: 'Bearer ' + env.CLOUDFLARE_API_TOKEN },
      redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error('Cloudflare did not confirm private backup settings.');
    return response.json();
  }));
  assertBucket(...settings);
}

export async function checkCiBeforeDeploy(state, env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true') return;
  if (env.CRAFTED_RELEASE_MODE !== 'release') throw new Error('Setup check cannot publish.');
  checkMain(env);
  await verifyPrivateR2(env);
  const receipt = readJson(resolve(root, '.portfolio-release/ci-backup.json'));
  const archive = resolve(env.RUNNER_TEMP, 'crafted-release-backup', 'backup.tar.gz.age');
  const archiveSha = run('sha256sum', [archive]).trim().split(/\s+/)[0];
  assertReceipt(receipt, state, env, currentDeployment(), archiveSha);
}

async function main(command, env) {
  if (command === 'validate') {
    assertConfig(env);
    checkMain(env);
  } else if (command === 'backup-settings') {
    await verifyPrivateR2(env);
  } else if (command === 'deployment') {
    console.log(currentDeployment());
  } else if (command === 'backup-directory') {
    const state = readJson(resolve(root, '.portfolio-release/prepared.json'));
    const directory = resolve(state.backupPath);
    if (state.commit !== env.REVIEWED_SHA || directory !== resolve(root, 'backups', basename(directory))) {
      throw new Error('Prepared backup path or reviewed SHA does not match this checkout.');
    }
    console.log(directory);
  } else {
    throw new Error('Unknown production release check.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(process.argv[2], process.env); }
  catch { console.error('Crafted CI release validation failed.'); process.exitCode = 1; }
}
