// A commit is releasable when its latest main ci run succeeded and so did the publication of that run.
// A workflow_run's head SHA belongs to the publisher, so discover the publication by CI run ID.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const newest = runs => runs.sort((a, b) => b.id - a.id)[0];

export function qualify({ repository, sha, runs, run }) {
  function verify(record, path) {
    assert.equal(record.path, '.github/workflows/' + path);
    assert.equal(record.head_repository?.full_name, repository);
    assert.equal(record.status, 'completed', path + ' run ' + record.id + ' has not finished');
    assert.equal(record.conclusion, 'success', path + ' run ' + record.id + ' did not succeed');
  }
  assert.match(sha, /^[0-9a-f]{40}$/);
  const ci = newest(runs('ci.yml', 'branch=main&head_sha=' + sha).filter(r =>
    r.event === 'push' || r.event === 'workflow_dispatch'));
  assert.ok(ci && ci.head_sha === sha && ci.head_branch === 'main', 'No ci run on main for ' + sha);
  verify(ci, 'ci.yml');
  const title = 'Publish images from ci run ' + ci.id;
  const pub = newest(runs('publish-images.yml', 'branch=main&created=%3E%3D' + ci.created_at.slice(0, 10))
    .filter(r => r.display_title === title));
  assert.ok(pub && pub.head_branch === 'main' && (pub.event === 'workflow_run' ||
    pub.event === 'workflow_dispatch'), 'No publication for ' + sha);
  verify(pub, 'publish-images.yml');
  // Reject a rerun that started during the check.
  for (const original of [ci, pub]) {
    const current = run(original.id);
    assert.equal(current.run_attempt, original.run_attempt, 'Run ' + original.id + ' was rerun');
    assert.equal(current.status, 'completed');
    assert.equal(current.conclusion, 'success');
  }
  return { sha, ci: String(ci.id), attempt: String(ci.run_attempt),
    publication: String(pub.id), publicationAttempt: String(pub.run_attempt) };
}

if (import.meta.main) {
  const repository = process.env.GITHUB_REPOSITORY;
  const api = path => JSON.parse(execFileSync('gh', ['api', 'repos/' + repository + '/actions/' + path],
    { encoding: 'utf8', timeout: 60000, maxBuffer: 32 << 20 }));
  const verified = qualify({
    repository, sha: process.argv[2],
    runs(file, query) {
      const result = [];
      for (let page = 1; page <= 10; page++) {
        const batch = api('workflows/' + file + '/runs?' + query + '&per_page=100&page=' + page);
        result.push(...batch.workflow_runs);
        if (result.length >= batch.total_count) return result;
      }
      throw new Error('Incomplete workflow history');
    },
    run: id => api('runs/' + id),
  });
  console.log(JSON.stringify(verified));
}
