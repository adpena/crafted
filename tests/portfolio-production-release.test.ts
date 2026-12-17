import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { assertDispatch, assertConfig, assertBucket, assertStoredBackup, assertReceipt, deploymentIdentity } from '../scripts/portfolio-release-ci.mjs';

const sha = 'a'.repeat(40);
const digest = 'b'.repeat(64);
const id = 'fea88876-a5b8-4c90-85a6-aaaaaaaaaaaa';
const etag = '"' + 'a'.repeat(32) + '"';
const env = {
  GITHUB_ACTIONS:'true', GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_REPOSITORY:'adpena/crafted',
  GITHUB_REF:'refs/heads/main', GITHUB_SHA:sha, REVIEWED_SHA:sha, CRAFTED_RELEASE_MODE:'release',
  GITHUB_RUN_ID:'10', GITHUB_RUN_ATTEMPT:'1',
  CLOUDFLARE_ACCOUNT_ID:'c'.repeat(32), CRAFTED_BACKUP_BUCKET:'example-private-backups',
  CRAFTED_BACKUP_AGE_RECIPIENT:'age1' + 'q'.repeat(58),
};
const managed = { success:true, result:{enabled:false} };
const custom = { success:true, result:{domains:[]} };
const lock = { success:true, result:{rules:[{enabled:true,prefix:'crafted/',condition:{type:'Age',maxAgeSeconds:2592000}}]} };
const state = {commit:sha, tree:'def', backupSha256:digest};
const receipt = {reviewedSha:sha, gitTree:state.tree, manifestSha:digest, archiveSha:digest,
  bucket:env.CRAFTED_BACKUP_BUCKET, key:'crafted/'+sha+'/10-1.tar.gz.age', etag,
  recipient:env.CRAFTED_BACKUP_AGE_RECIPIENT, predecessor:id};

it('rejects automatic events, other repositories and unreviewed or stale SHAs', () => {
  expect(() => assertDispatch(env, sha, sha)).not.toThrow();
  for (const invalid of [{GITHUB_ACTIONS:'false'}, {GITHUB_EVENT_NAME:'pull_request'}, {GITHUB_EVENT_NAME:'push'},
    {GITHUB_REPOSITORY:'other/crafted'}, {GITHUB_REF:'refs/heads/draft'}, {GITHUB_SHA:'d'.repeat(40)}, {REVIEWED_SHA:'aaaaaaa'}, {CRAFTED_RELEASE_MODE:'unexpected'}])
    expect(() => assertDispatch({...env,...invalid}, sha, sha)).toThrow();
  expect(() => assertDispatch(env, 'd'.repeat(40), sha)).toThrow();
  expect(() => assertDispatch(env, sha, 'd'.repeat(40))).toThrow();
});

it('refuses the media bucket, public backups, missing settings and unrelated or short locks', () => {
  expect(() => assertConfig(env)).not.toThrow();
  expect(() => assertConfig({...env, CRAFTED_BACKUP_BUCKET:'crafted-media'})).toThrow();
  expect(() => assertConfig({...env, CRAFTED_BACKUP_AGE_RECIPIENT:'missing'})).toThrow();
  expect(() => assertBucket(managed, custom, lock)).not.toThrow();
  expect(() => assertBucket({success:true,result:{enabled:true}}, custom, lock)).toThrow();
  expect(() => assertBucket(managed, {success:true,result:{domains:[{enabled:false}]}}, lock)).toThrow();
  expect(() => assertBucket(managed, custom, {})).toThrow();
  for (const rule of [{prefix:'other/'}, {enabled:false}, {condition:{type:'Age',maxAgeSeconds:100}}])
    expect(() => assertBucket(managed, custom, {success:true,result:{rules:[{...lock.result.rules[0],...rule}]}})).toThrow();
});

it('requires the same encrypted bytes, metadata hash and ETag', () => {
  const put = {ETag:etag}, get = {ETag:etag,Metadata:{sha256:digest}};
  expect(() => assertStoredBackup(put,get,digest,digest)).not.toThrow();
  expect(() => assertStoredBackup(put,get,digest,'c'.repeat(64))).toThrow();
  expect(() => assertStoredBackup(put,{...get,ETag:'different'},digest,digest)).toThrow();
  expect(() => assertStoredBackup(put,{...get,Metadata:{}},digest,digest)).toThrow();
});

it('stops on competing deployments and stale backup receipts', () => {
  expect(() => assertReceipt(receipt,state,env,id,digest)).not.toThrow();
  expect(() => assertReceipt(receipt,state,env,id.replace('a','b'),digest)).toThrow();
  for (const invalid of [{recipient:'different'}, {manifestSha:'different'}, {gitTree:'different'}, {key:'different'}])
    expect(() => assertReceipt({...receipt,...invalid},state,env,id,digest)).toThrow();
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
  expect(workflow).not.toMatch(/upload-artifact|wrangler deploy/);
  const native = readFileSync('scripts/portfolio-release.mjs','utf8');
  expect(native).toContain('await checkCiBeforeDeploy(state);');
  expect(native.indexOf('await checkCiBeforeDeploy(state);')).toBeLessThan(native.indexOf("run(wrangler, ['deploy']"));
});
