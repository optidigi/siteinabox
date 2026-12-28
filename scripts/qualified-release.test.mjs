import test from 'node:test';
import assert from 'node:assert/strict';
import { qualify } from './qualified-release.mjs';

const sha = 'a'.repeat(40);
const images = ['ghcr.io/owner/web', 'ghcr.io/owner/site'];
const released = images.map((image, index) => image + '@sha256:' + String(index).repeat(64));
function fixture() {
  const repository = 'owner/project';
  const green = { status: 'completed', conclusion: 'success' };
  const ci = { ...green, id: 21, run_attempt: 2, head_sha: sha, head_branch: 'main', event: 'push',
    head_repository: { full_name: repository }, path: '.github/workflows/ci.yml', created_at: '2026-01-01T00:00:00Z' };
  const pub = { ...ci, id: 22, head_sha: 'b'.repeat(40), event: 'workflow_run',
    path: '.github/workflows/publish-images.yml', display_title: 'Publish images from ci run 21' };
  const jobs = { 21: ['required-ci', 'package-quality'], 22: ['publish'] };
  const receipt = { version: 1, sha, ci: '21', attempt: '2', source: '21', sourceAttempt: '2',
    publication: '22', publicationAttempt: '2', digests: [...released] };
  return { repository, sha, images, released, ci, pub, receipt, jobs, workflow: 'publish-images.yml', required: ['required-ci', 'package-quality'],
    runs: (file) => file === 'ci.yml' ? [ci] : [pub],
    run: id => Number(id) === 21 ? ci : pub,
    listJobs: id => jobs[id].map(name => ({ name, ...green })),
    download: () => receipt };
}
test('promote only the complete published set for the selected main push', () => {
  const data = fixture();
  assert.equal(qualify(data).publication, '22');
  data.receipt.digests.pop();
  assert.throws(() => qualify(data));
});

test('reject stale, unrelated, incomplete, failed or changed evidence', () => {
  for (const change of [
    data => { data.ci.status = 'in_progress'; },
    data => { data.ci.conclusion = 'cancelled'; },
    data => { data.ci.path = '.github/workflows/other.yml'; },
    data => { data.ci.head_sha = 'f'.repeat(40); },
    data => { data.ci.event = 'pull_request'; },
    data => { data.ci.run_attempt++; },
    data => { data.pub.run_attempt++; },
    data => { data.pub.conclusion = 'failure'; },
    data => { data.pub.display_title += '1'; },
    data => { data.jobs[21].shift(); },
    data => { data.jobs[22].shift(); },
    data => { data.receipt.digests[0] = images[0] + '@sha256:' + 'f'.repeat(64); },
    data => { data.receipt.sha = 'b'.repeat(40); },
    data => { data.receipt.publication = '23'; },
    data => { data.listJobs = id => data.jobs[id].map(name => ({ name, status: 'completed', conclusion: 'skipped' })); },
    data => { data.download = () => { throw new Error('expired'); }; },
  ]) {
    const data = fixture();
    change(data);
    assert.throws(() => qualify(data), String(change));
  }
});

test('manual publication must match the exact canonical attempt too', () => {
  const data = fixture();
  data.pub.event = 'workflow_dispatch';
  assert.equal(qualify(data).ci, '21');
  data.receipt.attempt = '1';
  assert.throws(() => qualify(data));
});
