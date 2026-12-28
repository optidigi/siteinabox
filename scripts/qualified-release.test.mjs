import test from 'node:test';
import assert from 'node:assert/strict';
import { qualify } from './qualified-release.mjs';

const sha = 'a'.repeat(40);
function fixture() {
  const repository = 'owner/project';
  const ci = { status: 'completed', conclusion: 'success', id: 21, run_attempt: 2, head_sha: sha,
    head_branch: 'main', event: 'push', head_repository: { full_name: repository },
    path: '.github/workflows/ci.yml', created_at: '2026-01-01T00:00:00Z' };
  const pub = { ...ci, id: 22, head_sha: 'b'.repeat(40), event: 'workflow_run',
    path: '.github/workflows/publish-images.yml', display_title: 'Publish images from ci run 21' };
  const history = { 'ci.yml': [ci], 'publish-images.yml': [pub] };
  return { repository, sha, ci, pub, history,
    runs: file => [...history[file]],
    run: id => ({ ...(Number(id) === 21 ? ci : pub) }) };
}

test('release a commit with a successful main ci run and publication', () => {
  assert.deepEqual(qualify(fixture()),
    { sha, ci: '21', attempt: '2', publication: '22', publicationAttempt: '2' });
  for (const change of [
    data => { data.ci.event = 'workflow_dispatch'; },
    data => { data.pub.event = 'workflow_dispatch'; },
  ]) {
    const data = fixture();
    change(data);
    assert.equal(qualify(data).ci, '21');
  }
});

test('refuse a missing, unfinished, failed, unrelated or rerun build', () => {
  for (const change of [
    data => { data.history['ci.yml'] = []; },
    data => { data.history['publish-images.yml'] = []; },
    data => { data.ci.status = 'in_progress'; },
    data => { data.ci.conclusion = 'cancelled'; },
    data => { data.ci.path = '.github/workflows/other.yml'; },
    data => { data.ci.head_sha = 'f'.repeat(40); },
    data => { data.ci.head_branch = 'other'; },
    data => { data.ci.head_repository = { full_name: 'fork/project' }; },
    data => { data.ci.event = 'pull_request'; },
    data => { data.pub.status = 'queued'; },
    data => { data.pub.conclusion = 'failure'; },
    data => { data.pub.conclusion = 'skipped'; },
    data => { data.pub.display_title += '1'; },
    // Only the latest run counts, not an earlier success.
    data => { data.history['ci.yml'].push({ ...data.ci, id: 30, conclusion: 'failure' }); },
    data => { data.history['publish-images.yml'].push({ ...data.pub, id: 31, conclusion: 'failure' }); },
    // A rerun that starts during the check.
    data => { data.run = id => ({ ...(Number(id) === 21 ? data.ci : data.pub), run_attempt: 3 }); },
    data => { data.run = () => ({ ...data.ci, status: 'in_progress', conclusion: null }); },
  ]) {
    const data = fixture();
    change(data);
    assert.throws(() => qualify(data), undefined, String(change));
  }
});
