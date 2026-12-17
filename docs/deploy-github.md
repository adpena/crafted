# Crafted production releases from GitHub Actions

This manually triggered workflow publishes the existing Crafted production
Worker at https://adpena.com/. It does not provision services, run database
migrations or deploy automatically. It accepts only a narrow set of reviewed
presentation, résumé and release-guard paths compared with the fixed main
baseline. Other code, dependencies, Worker configuration, binding or route
changes, schema migrations and CMS operations need a different release plan.

## One-time setup

1. In [Actions environment settings](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments),
   create `crafted-production`. Under deployment branches, choose selected
   branches and allow only `main`. No additional reviewer is required.
2. Set the environment variable `CRAFTED_CLOUDFLARE_ACCOUNT_ID` to the account
   that owns the existing Crafted Worker, database and cache. Set the
   environment secret `CRAFTED_CLOUDFLARE_RELEASE_TOKEN` directly in GitHub.
   Do not paste it into chat, commit it, or expose it to pull requests.
3. Use a Cloudflare account-owned token scoped to that account, with
   [Individual Workers Editor](https://developers.cloudflare.com/workers/authorization/workers/)
   for the existing `crafted` Worker, D1 Write (required for
   [D1 export](https://developers.cloudflare.com/api/d1/methods/export/);
   also accepts [bookmark reads](https://developers.cloudflare.com/api/d1/time-travel/methods/get-bookmark/)),
   and Workers KV Storage Write (invalidates two existing cache keys).
   Do not grant DNS, routes, tail, admin, or R2 data permissions. The
   [static asset upload API](https://developers.cloudflare.com/api/workers/assets/upload/methods/create-session/)
   does not explicitly list the individual Worker role; if publishing is
   denied, record the failing operation and stop. Do not auto-broaden permissions
   or retry with a more privileged token.

The workflow uses standard GitHub-hosted runners in a public repository,
which [GitHub does not charge for](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).
It requires no new product, external storage, R2 bucket, plan upgrade,
payment setup, artifacts or cache. Existing Cloudflare usage limits and
any existing account billing still apply. The existing MEDIA binding stays
unchanged; releases with CMS media rows are refused rather than attempting
an R2 read or treating those objects as recoverable from D1.

## Check and release

- Merge review-approved code through the normal process and wait for
  **Quality Checks** to pass for the exact resulting `main` SHA.
- In Actions, choose **Release Crafted portfolio**, **Run workflow**, branch
  **main**, and paste the full SHA. Leave the default **check-setup** the
  first time. This checks read-only access, the production target, absence
  of external media, and the D1 Time Travel recovery point. It does not
  export the database, publish the Worker, or test write permissions.
- Review the exact commit, confirm there are no simultaneous native releases
  or CMS edits, then dispatch explicitly in **release** mode. The native
  prepare command exports D1 into the transient runner, reconstructs and
  checks the SQLite backup, and verifies CMS contents. The release guard
  checks both the same historical Time Travel point and unchanged active
  deployment again immediately before publication. The native ship command
  and an independent public verification both have to pass.
- If the run fails, the public job log gives an allowlisted stage, reason,
  process exit and, when available, HTTP status or a recognized Cloudflare code. It never prints command
  output, provider error text, database rows, or private file paths. A
  `publication=may-have-started` notice means to verify what's live before
  retrying. Inspect Cloudflare's Worker deployment history and the site's
  public URLs. A rollback of the previous Worker version is the first
  recovery option for this presentation-only path.

## Recovery limitations

The local export is not a durable backup. It and detailed private logs
are deleted with the runner; no production export, bookmark, or records
are written to GitHub logs or artifacts. The log records only the UTC
recovery timestamp and reviewed commit. Retrieve the bookmark for that
timestamp in Cloudflare if needed. [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)
keeps 7 days on Workers Free and 30 days on existing Workers Paid plans at no
additional charge. It does not cover media, KV, Worker secrets or an
independent copy. A D1 restore is never automated: it overwrites existing
data, can discard post-bookmark writes and must be separately authorized.
Keep CMS editing paused during the native export; Cloudflare documents
that a running export blocks other database requests.
