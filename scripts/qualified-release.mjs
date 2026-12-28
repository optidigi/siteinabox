// Qualification receipt v1. A workflow_run's head SHA belongs to the publisher,
// so discover it by CI run ID and verify the source separately.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const newest = runs => runs.sort((a, b) => b.id - a.id)[0];

export function qualify({ repository, sha, workflow, images, released, runs, run, listJobs, download, required }) {

  function verify(record, path, names) {
    assert.equal(record.path, '.github/workflows/' + path);
    assert.equal(record.head_repository?.full_name, repository);
    assert.equal(record.status, 'completed');
    assert.equal(record.conclusion, 'success');
    assert.ok(Number.isSafeInteger(record.run_attempt) && record.run_attempt > 0);
    const jobs = listJobs(record.id);
    for (const name of names) {
      const matches = jobs.filter(job => job.name === name);
      assert.ok(matches.length === 1 && matches[0].status === 'completed' &&
        matches[0].conclusion === 'success', 'Missing or unsuccessful job: ' + name);
    }
  }
  assert.match(sha, /^[0-9a-f]{40}$/);
  const ci = newest(runs('ci.yml', 'branch=main&head_sha=' + sha).filter(r =>
    r.event === 'push' || (r.event === 'workflow_dispatch')));
  assert.ok(ci && ci.head_sha === sha && ci.head_branch === 'main', 'No exact main CI run');
  verify(ci, 'ci.yml', required);
  const title = 'Publish images from ci run ' + ci.id;
  const pub = newest(runs(workflow, 'branch=main&created=%3E%3D' + ci.created_at.slice(0, 10))
    .filter(r => r.display_title === title));
  assert.ok(pub && pub.head_branch === 'main' && (pub.event === 'workflow_run' ||
    (pub.event === 'workflow_dispatch')), 'No matching publication for ' + sha);
  verify(pub, workflow, ['publish']);
  const receipt = download(pub);
  assert.equal(receipt.version, 1);
  assert.equal(receipt.sha, sha);
  assert.equal(receipt.ci, String(ci.id));
  assert.equal(receipt.attempt, String(ci.run_attempt));
  assert.equal(receipt.publication, String(pub.id));
  assert.equal(receipt.publicationAttempt, String(pub.run_attempt));
  assert.ok(images.length && new Set(images).size === images.length);
  assert.deepEqual(released.map(line => line.split('@')[0]).sort(), [...images].sort());
  for (const line of released) assert.match(line, /^[^@]+@sha256:[a-f0-9]{64}$/);
  assert.deepEqual([...receipt.digests].sort(), [...released].sort(), 'Published image set changed');
  // Reject a retry that started while the proof was being downloaded.
  for (const original of [ci, pub]) {
    const current = run(original.id);
    assert.equal(current.run_attempt, original.run_attempt);
    assert.equal(current.status, 'completed');
    assert.equal(current.conclusion, 'success');
  }
  return receipt;
}

if (import.meta.main) {
  const repository = process.env.GITHUB_REPOSITORY;
  const workflow = 'publish-images.yml';
  const gh = args => execFileSync('gh', args, { encoding: 'utf8', timeout: 60000, maxBuffer: 32 << 20 });
  const api = path => JSON.parse(gh(['api', 'repos/' + repository + '/actions/' + path]));
  const lines = path => readFileSync(path, 'utf8').trim().split('\n');
  const required = ['required-ci'];
  {
    const matrix = JSON.parse(readFileSync('docs/verification-matrix.json', 'utf8'));
    for (const id of matrix.profiles.ci) {
      const check = matrix.checks.find(item => item.id === id);
      required.push(check.ciContext ?? check.ciJob);
    }
  }
  const receipt = qualify({
    repository, workflow, required, sha: process.argv[2], images: process.env.IMAGES.trim().split(/\s+/),
    released: lines('released'),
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
    listJobs(id) {
      const batch = api('runs/' + id + '/jobs?filter=latest&per_page=100');
      assert.equal(batch.jobs.length, batch.total_count);
      return batch.jobs;
    },
    download(pub) {
      const dir = mkdtempSync(join(tmpdir(), 'qualification-'));
      try {
        gh(['run', 'download', String(pub.id), '--repo', repository, '--name',
          'qualification-' + pub.run_attempt, '--dir', dir]);
        return JSON.parse(readFileSync(join(dir, 'qualification.json'), 'utf8'));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  });
  console.log(JSON.stringify(receipt));
}
