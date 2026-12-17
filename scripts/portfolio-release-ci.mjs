import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const shaPattern = /^[a-f0-9]{40}$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const baseline = 'cf5f0e32c033370e177d49cc8446643ef61a6ef8';
const d1 = '54c69d85-aa2f-403d-93ba-40fb36b05c37';
const allowedPaths = new Set([
  '.github/workflows/crafted-production.yml', 'docs/deploy-github.md',
  'scripts/portfolio-release.mjs', 'scripts/portfolio-release-ci.mjs',
  'scripts/portfolio-release-ci.sh', 'scripts/backup-site.py',
  'tests/portfolio-production-release.test.ts',
  'src/pages/index.astro', 'src/styles/global.css', 'src/data/resumes/profile.json',
  'public/resumes/Alejandro_Pena_Resume.pdf', 'tests/resume-data.test.ts',
  'e2e/tests/portfolio.spec.ts',
]);

const stages = new Map(Object.entries({
  'backup-export': 'BACKUP_EXPORT_FAILED',
  'backup-validation': 'BACKUP_RESTORE_OR_SNAPSHOT_INVALID',
  'prepared-state': 'PREPARED_STATE_UNAVAILABLE',
  'workspace': 'WORKTREE_NOT_CLEAN',
  'recovery-state': 'PREPARED_STATE_MISMATCH',
  'typecheck': 'TYPECHECK_FAILED',
  'unit-tests': 'UNIT_TESTS_FAILED',
  'backup-tests': 'BACKUP_TESTS_FAILED',
  'build': 'BUILD_FAILED',
  'guarded-main': 'MAIN_OR_SCOPE_CHANGED',
  'guarded-receipt': 'RECOVERY_RECEIPT_INVALID',
  'guarded-predecessor': 'ACTIVE_DEPLOYMENT_LOOKUP_FAILED',
  'guarded-bookmark': 'RECOVERY_BOOKMARK_LOOKUP_FAILED',
  'guarded-recovery': 'DEPLOYMENT_OR_RECOVERY_CHANGED',
  'worker-publish': 'WRANGLER_DEPLOY_FAILED',
  'cache-invalidation': 'CACHE_INVALIDATION_FAILED',
  'cms-verification': 'POST_DEPLOY_PREPARED_STATE_MISMATCH',
  'site-verification': 'LIVE_SITE_VERIFICATION_FAILED',
  'artifact-verification': 'LIVE_ARTIFACT_VERIFICATION_FAILED',
  'deployment-receipt': 'DEPLOYMENT_RECEIPT_FAILED',
  'd1-target': 'D1_TARGET_CHECK_FAILED',
  'bookmark-preflight': 'RECOVERY_BOOKMARK_LOOKUP_FAILED',
  'deployment-preflight': 'ACTIVE_DEPLOYMENT_LOOKUP_FAILED',
}));
const publishStages = new Set(['worker-publish', 'cache-invalidation', 'cms-verification', 'site-verification',
  'artifact-verification', 'deployment-receipt']);
const validExit = value => Number.isInteger(value) && value >= 1 && value <= 255;
const validHttp = value => Number.isInteger(value) && value >= 400 && value <= 599;
// The pinned Wrangler classifies 9106/10000 as authentication errors.
const providerReasons = new Map([
  [9106, 'CLOUDFLARE_AUTHENTICATION_FAILED'],
  [10000, 'CLOUDFLARE_AUTHENTICATION_FAILED'],
  [10023, 'CLOUDFLARE_ACCESS_DENIED'],
]);
export function classifyWrangler(stderr) {
  if (typeof stderr !== 'string' || stderr.length > 256 * 1024) return undefined;
  const output = stderr.replace(/\x1b\[[0-9;]*m/g, '');
  if (!/^\s*✘ \[ERROR\] A request to the Cloudflare API \(\/accounts\/[^\r\n]*\) failed\.[ \t]*\r?$/m.test(output)) return undefined;
  // Only accept unique, known codes from a complete indented Wrangler API note.
  const codes = [...output.matchAll(/^[ \t]+[^\r\n]* \[code: (\d{4,6})\][ \t]*\r?$/gm)].map(match => Number(match[1]));
  const unique = [...new Set(codes)];
  return unique.length === 1 && providerReasons.has(unique[0]) ? unique[0] : undefined;
}
const reported = new WeakSet();

export async function releaseStage(stage, operation, env = process.env) {
  if (!stages.has(stage)) throw new Error('Unknown release diagnostic stage.');
  try {
    return await operation();
  } catch (error) {
    if (env.GITHUB_ACTIONS === 'true' && env.CRAFTED_DIAGNOSTIC_DIR &&
        !(error && typeof error === 'object' && reported.has(error))) {
      const diagnostic = {stage, reason: stages.get(stage),
        ...(stage === 'worker-publish' && providerReasons.has(error?.releaseProviderCode) ? {provider: error.releaseProviderCode} : {}),
        ...(validExit(error?.status) ? {exit: error.status} : {}),
        ...(validHttp(error?.releaseHttpStatus) ? {http: error.releaseHttpStatus} : {})};
      try {
        writeFileSync(join(env.CRAFTED_DIAGNOSTIC_DIR, 'failure.json'), JSON.stringify(diagnostic),
          {mode: 0o600, flag: 'wx'});
      } catch { /* Keep the original error; the wrapper has a fixed fallback. */ }
      if (error && typeof error === 'object') reported.add(error);
    }
    throw error;
  }
}

export function formatDiagnostic(value, workflowExit) {
  if (!value || !stages.has(value.stage) || value.reason !== stages.get(value.stage)) return null;
  const detail = validExit(value.exit) ? ' command-exit=' + value.exit : '';
  const http = validHttp(value.http) ? ' http=' + value.http : '';
  const provider = value.stage === 'worker-publish' && providerReasons.has(value.provider) ? value.provider : undefined;
  const reason = provider === undefined ? stages.get(value.stage) : providerReasons.get(provider);
  return 'Crafted release failed: stage=' + value.stage + ' reason=' + reason +
    ' exit=' + (validExit(workflowExit) ? workflowExit : 1) + detail + http + (provider === undefined ? '' : ' provider-code=' + provider) +
    ' publication=' + (publishStages.has(value.stage) ? 'may-have-started' : 'not-attempted') + '.';
}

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
  if (!/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID ?? '')) {
    throw new Error('Required Crafted Cloudflare account ID is missing or invalid.');
  }
}

export function assertPresentationChanges(paths) {
  const required = ['src/pages/index.astro', 'src/data/resumes/profile.json', 'public/resumes/Alejandro_Pena_Resume.pdf'];
  if (required.some(path => !paths.includes(path)) || paths.some(path => !allowedPaths.has(path))) {
    throw new Error('Refusing changes outside the reviewed portfolio presentation and release guard paths.');
  }
}

export function parseBookmark(response) {
  const value = response?.result?.bookmark;
  if (response?.success !== true || !/^[a-f0-9]{8}(?:-[a-f0-9]{8}){2}-[a-f0-9]{32}$/.test(value ?? '')) {
    throw new Error('Could not verify native D1 Time Travel recovery.');
  }
  return value;
}

export function assertNoMedia(mediaCount) {
  if (mediaCount !== 0) throw new Error('Included recovery cannot cover external media.');
}

export function deploymentIdentity(active) {
  if (!idPattern.test(active?.id ?? '') || !Number.isFinite(Date.parse(active.created_on)) ||
      !Array.isArray(active.versions) || active.versions.length !== 1 ||
      !idPattern.test(active.versions[0]?.version_id ?? '') || active.versions[0].percentage !== 100) {
    throw new Error('Cannot establish a single 100% active Crafted deployment.');
  }
  return active.id;
}

export function assertReceipt(receipt, state, env, predecessor, bookmark, now = Date.now()) {
  const recoveryTime = Date.parse(receipt.recoveryTime);
  if (receipt.reviewedSha !== env.REVIEWED_SHA || state.commit !== env.REVIEWED_SHA ||
      receipt.gitTree !== state.tree || !sha256Pattern.test(receipt.manifestSha ?? '') ||
      receipt.manifestSha !== state.backupSha256 || receipt.predecessor !== predecessor ||
      !idPattern.test(predecessor ?? '') || receipt.bookmark !== bookmark || !bookmark ||
      !Number.isFinite(recoveryTime) || recoveryTime > now || now - recoveryTime > 45 * 60_000) {
    throw new Error('Verified backup, recovery point, reviewed revision or predecessor changed.');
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

const checkScope = () => {
  run('git', ['merge-base', '--is-ancestor', baseline, 'HEAD']);
  const paths = run('git', ['diff', '--no-renames', '--name-only', '-z', baseline, 'HEAD']).split('\0').filter(Boolean);
  assertPresentationChanges(paths);
  // Refuse deletions, symlinks and gitlinks at otherwise permitted paths.
  const entries = run('git', ['ls-tree', '-z', 'HEAD', '--', ...paths]).split('\0').filter(Boolean);
  if (entries.length !== paths.length || entries.some(entry => !/^100(?:644|755) blob [a-f0-9]{40}\t/.test(entry))) {
    throw new Error('Only regular files are allowed on the presentation release path.');
  }
};

async function d1Get(env, path = '', timestamp) {
  assertConfig(env);
  if (!env.CLOUDFLARE_API_TOKEN) throw new Error('Scoped release credential is missing.');
  const target = new URL('https://api.cloudflare.com/client/v4/accounts/' + env.CLOUDFLARE_ACCOUNT_ID +
    '/d1/database/' + d1 + path);
  if (timestamp) target.searchParams.set('timestamp', timestamp);
  const response = await fetch(target, {
    headers: { Authorization: 'Bearer ' + env.CLOUDFLARE_API_TOKEN },
    redirect: 'error', signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw Object.assign(new Error('Cloudflare did not confirm the D1 target or recovery point.'),
    {releaseHttpStatus: response.status});
  return response.json();
}

const bookmark = async (env, timestamp) => parseBookmark(await d1Get(env, '/time_travel/bookmark', timestamp));

export async function checkCiBeforeDeploy(state, env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true') return;
  if (env.CRAFTED_RELEASE_MODE !== 'release') throw new Error('Setup check cannot publish.');
  await releaseStage('guarded-main', () => { checkMain(env); checkScope(); }, env);
  const receipt = await releaseStage('guarded-receipt', () => readJson(resolve(root, '.portfolio-release/ci-backup.json')), env);
  const predecessor = await releaseStage('guarded-predecessor', currentDeployment, env);
  const historical = await releaseStage('guarded-bookmark', () => bookmark(env, receipt.recoveryTime), env);
  await releaseStage('guarded-recovery', () => assertReceipt(receipt, state, env, predecessor, historical), env);
}

async function main(command, env) {
  if (command === 'validate') {
    assertConfig(env);
    checkMain(env);
    checkScope();
  } else if (command === 'diagnostic') {
    const serialized = readFileSync(join(env.CRAFTED_DIAGNOSTIC_DIR, 'failure.json'), 'utf8');
    if (serialized.length > 500) throw new Error('Invalid diagnostic.');
    const publicLine = formatDiagnostic(JSON.parse(serialized), Number(process.argv[3]));
    if (!publicLine) throw new Error('Invalid diagnostic.');
    console.log(publicLine);
  } else if (command === 'target') {
    await releaseStage('d1-target', async () => {
      const info = await d1Get(env);
      if (info.success !== true || info.result?.uuid !== d1 || info.result?.name !== 'crafted' ||
          info.result?.version !== 'production') throw new Error('Wrong D1 target or unsupported backend.');
      const query = JSON.parse(run(resolve(root, 'node_modules/.bin/wrangler'),
        ['d1', 'execute', 'crafted', '--remote', '--command', 'SELECT COUNT(*) AS n FROM media', '--json']));
      if (query.length !== 1 || query[0].success !== true || query[0].results?.length !== 1) {
        throw new Error('Could not check for external media.');
      }
      assertNoMedia(query[0].results[0].n);
    }, env);
  } else if (command === 'bookmark') {
    const timestamp = process.argv[3];
    if (timestamp && !Number.isFinite(Date.parse(timestamp))) throw new Error('Invalid recovery time.');
    console.log(await releaseStage('bookmark-preflight', () => bookmark(env, timestamp), env));
  } else if (command === 'deployment') {
    console.log(await releaseStage('deployment-preflight', currentDeployment, env));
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
