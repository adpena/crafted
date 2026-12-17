import { expect, it, vi } from 'vitest';
import { verifyLive } from '../scripts/portfolio-release.mjs';
import { readFileSync } from 'node:fs';
import { assertDispatch, assertConfig, assertPresentationChanges, assertNoMedia, parseBookmark, assertReceipt, deploymentIdentity } from '../scripts/portfolio-release-ci.mjs';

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

it('checks presented legislative work only on the explicit release path', async () => {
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
    vi.stubGlobal('fetch', html());
    await expect(verifyLive('http://localhost')).resolves.toContain('/work/policy/hb2-support-staff-raises');
    vi.stubGlobal('fetch', html('/'));
    await expect(verifyLive('http://localhost')).rejects.toThrow('missing the reviewed legislative');
    vi.stubGlobal('fetch', html('/resume'));
    await expect(verifyLive('http://localhost')).rejects.toThrow('résumé is stale');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
