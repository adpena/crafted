import { expect, it, vi } from 'vitest';
import { localCheckEnvironment, verifyLive } from '../scripts/portfolio-release.mjs';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyWrangler, assertDispatch, assertConfig, assertPresentationChanges, assertNoMedia, parseBookmark, assertReceipt, deploymentIdentity } from '../scripts/portfolio-release-ci.mjs';

const sha = 'a'.repeat(40);
const digest = 'b'.repeat(64);
const id = 'fea88876-a5b8-4c90-85a6-aaaaaaaaaaaa';
const env = {
  GITHUB_ACTIONS:'true', GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_REPOSITORY:'adpena/crafted',
  GITHUB_REF:'refs/heads/main', GITHUB_SHA:sha, REVIEWED_SHA:sha, CRAFTED_RELEASE_MODE:'release',
  CLOUDFLARE_ACCOUNT_ID:'c'.repeat(32),
};
const time = '2026-12-17T12:00:00Z';
const now = Date.parse(time) + 60_000;
const bookmark = '00000001-00000002-00004e2f-0a83ea2fceebc654de0640c422be4653';
const state = {commit:sha, tree:'def', backupSha256:digest};
const receipt = {reviewedSha:sha, gitTree:state.tree, manifestSha:digest,
  recoveryTime: time, bookmark, predecessor:id};

it('rejects automatic events, other repositories and unreviewed or stale SHAs', () => {
  expect(() => assertDispatch(env, sha, sha)).not.toThrow();
  for (const invalid of [{GITHUB_ACTIONS:'false'}, {GITHUB_EVENT_NAME:'pull_request'}, {GITHUB_EVENT_NAME:'push'},
    {GITHUB_REPOSITORY:'other/crafted'}, {GITHUB_REF:'refs/heads/draft'}, {GITHUB_SHA:'d'.repeat(40)}, {REVIEWED_SHA:'aaaaaaa'}, {CRAFTED_RELEASE_MODE:'unexpected'}])
    expect(() => assertDispatch({...env,...invalid}, sha, sha)).toThrow();
  expect(() => assertDispatch(env, 'd'.repeat(40), sha)).toThrow();
  expect(() => assertDispatch(env, sha, 'd'.repeat(40))).toThrow();
});

it('requires the fixed account form, exact Cloudflare recovery point and no external media', () => {
  expect(() => assertConfig(env)).not.toThrow();
  expect(() => assertConfig({...env, CLOUDFLARE_ACCOUNT_ID:'wrong'})).toThrow();
  expect(parseBookmark({success:true,result:{bookmark}})).toBe(bookmark);
  expect(() => parseBookmark({success:false,result:{bookmark}})).toThrow();
  expect(() => parseBookmark({success:true,result:{bookmark:'malformed'}})).toThrow();
  expect(() => assertNoMedia(0)).not.toThrow();
  for (const value of [1, -1, '0', undefined]) expect(() => assertNoMedia(value)).toThrow();
});

it('accepts the exact PR #13 presentation changes and refuses unrelated or storage mutations', () => {
  const presentation = ['src/pages/index.astro', 'src/styles/global.css', 'src/data/resumes/profile.json',
    'public/resumes/Alejandro_Pena_Resume.pdf', 'tests/resume-data.test.ts', 'e2e/tests/portfolio.spec.ts'];
  expect(() => assertPresentationChanges(presentation)).not.toThrow();
  for (const path of ['wrangler.jsonc','src/worker.ts','migrations/0007.sql','package.json',
    'scripts/seed.mjs', 'src/pages/api/admin/backup.ts', 'public/resumes/private.pdf', 'src/assets/evil.js',
    '.github/workflows/other-deploy.yml', 'backups/data.sql', 'src/pages/index.astro\nother']) {
    expect(() => assertPresentationChanges([...presentation, path])).toThrow();
  }
  expect(() => assertPresentationChanges([])).toThrow();
});

it('stops on competing deployments and stale backup receipts', () => {
  expect(() => assertReceipt(receipt,state,env,id,bookmark,now)).not.toThrow();
  expect(() => assertReceipt(receipt,state,env,id.replace('a','b'),bookmark,now)).toThrow();
  for (const invalid of [{bookmark:'different'}, {manifestSha:'different'}, {gitTree:'different'}, {recoveryTime:'bad'}])
    expect(() => assertReceipt({...receipt,...invalid},state,env,id,bookmark,now)).toThrow();
  expect(() => assertReceipt(receipt,state,env,id,bookmark,now + 46 * 60_000)).toThrow();
  const active = {id, created_on:'2026-12-17T12:00:00Z',
    versions:[{version_id:id.replace('a','b'),percentage:100}]};
  expect(deploymentIdentity(active)).toBe(id);
  expect(() => deploymentIdentity([])).toThrow();
  expect(() => deploymentIdentity({...active,versions:[{...active.versions[0],percentage:50}]})).toThrow();
  expect(() => deploymentIdentity({...active,versions:[...active.versions,...active.versions]})).toThrow();
});

it('keeps automatic deployment events and GitHub production artifacts out of the release path', () => {
  const workflow = readFileSync('.github/workflows/crafted-production.yml','utf8');
  expect(workflow.split('\n').filter(line => /^  (?:push|pull_request|workflow_dispatch|schedule):/.test(line)))
    .toEqual(['  workflow_dispatch:']);
  expect(workflow).toContain('cancel-in-progress: false');
  expect(workflow).toContain('default: check-setup');
  expect(workflow).toContain('package-manager-cache: false');
  const wrapper = readFileSync('scripts/portfolio-release-ci.sh','utf8');
  expect(wrapper.indexOf('== check-setup')).toBeLessThan(wrapper.indexOf('npm run release:prepare'));
  expect(readFileSync('scripts/portfolio-release-ci.mjs','utf8')).toContain("env.CRAFTED_RELEASE_MODE !== 'release'");
  expect(workflow).toContain('environment: crafted-production');
  expect(workflow).not.toMatch(/upload-artifact|wrangler deploy|AWS_|CRAFTED_BACKUP_/);
  expect(wrapper).not.toMatch(/time-travel restore|r2.*(?:get|put|create)|upload-artifact/);
  expect(wrapper).toContain('CRAFTED_RELEASE_NO_EXTERNAL_MEDIA=1');
  const native = readFileSync('scripts/portfolio-release.mjs','utf8');
  expect(native).toContain('await checkCiBeforeDeploy(state);');
  expect(native.indexOf('await checkCiBeforeDeploy(state);')).toBeLessThan(native.indexOf("run(wrangler, ['deploy']"));
});

it('selects strict live verification explicitly, not through ambient unit-test settings', async () => {
  vi.stubEnv('GITHUB_ACTIONS', 'true');
  vi.stubEnv('CRAFTED_RELEASE_MODE', 'release');
  const home = 'Selected work CharterCostTracker Legislative &amp; policy work /resume ' +
    '/work/policy/the-lost-decade-and-a-half /work/policy/hb2-support-staff-raises';
  const html = (badPath?: string) => async (url: URL) => {
    if (/working-but-uncovered|building-action-network-on-cloudflare/.test(url.pathname)) {
      return new Response('Not found', {status: 404});
    }
    if (url.pathname === badPath) return new Response('Selected work CharterCostTracker');
    if (url.pathname === '/') return new Response(home);
    if (url.pathname === '/resume') return new Response('RedAppl VAN eligible for raises');
    return new Response(url.pathname.endsWith('.pdf') ? '%PDF-1.7' : 'full-stack engineer');
  };
  try {
    vi.stubGlobal('fetch', html('/'));
    await expect(verifyLive('http://localhost')).resolves.not.toContain('/work/policy/hb2-support-staff-raises');
    const verifyRelease = () => verifyLive('http://localhost', { verifyPresentation: true });
    vi.stubGlobal('fetch', html());
    await expect(verifyRelease()).resolves.toContain('/work/policy/hb2-support-staff-raises');
    vi.stubGlobal('fetch', html('/'));
    await expect(verifyRelease()).rejects.toThrow('missing the reviewed legislative');
    vi.stubGlobal('fetch', html('/resume'));
    await expect(verifyRelease()).rejects.toThrow('résumé is stale');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('gives local checks only local toolchain settings, not release or provider credentials', () => {
  const toolchain = {PATH: '/fixture/bin', HOME: '/fixture/home', CI: 'true', TMPDIR: '/fixture/tmp',
    ASTRO_TELEMETRY_DISABLED: '1', WRANGLER_SEND_METRICS: 'false'};
  const dispatch = {...env, ...toolchain, CRAFTED_DIAGNOSTIC_DIR: '/fixture/private',
    CRAFTED_RELEASE_NO_EXTERNAL_MEDIA: '1', CLOUDFLARE_API_TOKEN: 'synthetic-secret',
    CF_API_TOKEN: 'synthetic-alias', GH_TOKEN: 'synthetic-github-secret', AWS_SECRET_ACCESS_KEY: 'synthetic-aws-secret'};
  expect(localCheckEnvironment(dispatch)).toEqual(toolchain);
  expect(dispatch.CRAFTED_RELEASE_MODE).toBe('release');
  expect(dispatch.CLOUDFLARE_API_TOKEN).toBe('synthetic-secret');
});

it('only classifies verified Wrangler provider signatures', () => {
  const header = '✘ [ERROR] A request to the Cloudflare API (/accounts/private/worker) failed.\n\n';
  const notes = (code: number) => '  a private provider detail [code: ' + code + ']\n';
  expect(classifyWrangler(header + notes(9106))).toBe(9106);
  expect(classifyWrangler(header + notes(10000))).toBe(10000);
  expect(classifyWrangler(header + notes(10023))).toBe(10023);
  expect(classifyWrangler(notes(10023))).toBeUndefined();
  expect(classifyWrangler(header + notes(10023) + notes(10000))).toBeUndefined();
  expect(classifyWrangler(header + notes(424242))).toBeUndefined();
});

it('reports safe native diagnostics at the real shell entrypoint and discards private output', () => {
  const root = mkdtempSync(join(tmpdir(), 'crafted-diagnostic-test-'));
  const bin = join(root, 'bin');
  const runner = join(root, 'runner');
  const scripts = join(root, 'scripts');
  const wranglerBin = join(root, 'node_modules', '.bin');
  const marker = 'do-not-print-synthetic-secret-or-database-row';
  try {
    for (const directory of [bin, runner, scripts, wranglerBin]) mkdirSync(directory, {recursive: true});
    for (const name of ['portfolio-release-ci.sh','portfolio-release-ci.mjs','portfolio-release.mjs']) {
      copyFileSync(join('scripts',name), join(scripts,name));
    }
    const stub = (path: string, body: string) => {
      writeFileSync(path, '#!/usr/bin/env bash\nset -eu\n' + body + '\n');
      chmodSync(path, 0o700);
    };
    stub(join(wranglerBin,'wrangler'), 'printf "private %s\\n" "$PRIVATE_MARKER"');
    stub(join(bin,'node'), `
case "$2" in
  validate|target) exit 0;;
  deployment) echo fea88876-a5b8-4c90-85a6-aaaaaaaaaaaa; exit 0;;
  bookmark) echo 00000001-00000002-00004e2f-0a83ea2fceebc654de0640c422be4653; exit 0;;
  backup-directory) printf '%s/backups/dummy\\n' "$PWD"; exit 0;;
esac
exec "$REAL_NODE" "$@"
`);
    stub(join(bin,'git'), 'printf " M %s\\n" "$PRIVATE_MARKER"');
    stub(join(bin,'npm'), `
if [[ "$*" == 'run release:prepare' ]]; then
  mkdir -p .portfolio-release backups/dummy
  printf '{"tree":"fixture","commit":"%s","backupSha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}\\n' "$REVIEWED_SHA" >.portfolio-release/prepared.json
elif [[ "$*" == 'run ship' ]]; then
  printf 'private: %s\\n' "$PRIVATE_MARKER" >&2
  case "$TEST_CASE" in
    malformed)
      printf '{"stage":"%s","reason":"%s"}\\n' "$PRIVATE_MARKER" "$PRIVATE_MARKER" >"$CRAFTED_DIAGNOSTIC_DIR/failure.json"
      exit 4;;
    http)
      exec "$REAL_NODE" --input-type=module -e "
        import { releaseStage } from './scripts/portfolio-release-ci.mjs';
        await releaseStage('worker-publish', () => {throw Object.assign(new Error(process.env.PRIVATE_MARKER),
          {status: 12, releaseHttpStatus: 403, releaseProviderCode: 10023});});";;
    *) exec "$REAL_NODE" scripts/portfolio-release.mjs ship;;
  esac
else
  exit 5
fi
`);
    const run = (testCase: string, mode = 'release') => spawnSync('bash', ['scripts/portfolio-release-ci.sh'], {
      cwd: root, encoding: 'utf8', env: {...process.env, GITHUB_ACTIONS: 'true', CRAFTED_RELEASE_MODE: mode,
        RUNNER_TEMP: runner, PATH: bin + ':' + process.env.PATH, REAL_NODE: process.execPath,
        TEST_CASE: testCase, REVIEWED_SHA: sha, PRIVATE_MARKER: marker, CLOUDFLARE_API_TOKEN: marker},
    });
    for (const [mode, expected, status] of [
      ['workspace', 'stage=workspace reason=WORKTREE_NOT_CLEAN exit=1 publication=not-attempted', 1],
      ['malformed', 'stage=ship-entrypoint reason=COMMAND_FAILED exit=4', 4],
      ['http', 'stage=worker-publish reason=CLOUDFLARE_ACCESS_DENIED exit=1 command-exit=12 http=403 provider-code=10023 publication=may-have-started', 1],
    ] as const) {
      const job = run(mode);
      expect(job.status).toBe(status);
      expect(job.stderr).toContain(expected);
      expect(job.stdout + job.stderr).not.toContain(marker);
      expect(job.stdout + job.stderr).not.toContain(root);
      expect(readdirSync(runner)).toEqual([]);
    }
    const setup = run('http', 'check-setup');
    expect(setup.status).toBe(0);
    expect(setup.stdout).toContain('No export, storage upload, or deployment');
    expect(setup.stdout + setup.stderr).not.toContain(marker);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
