import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { normalizePath } from '../../plugins/buildorder/lib/paths.mjs';
import { git, gitResult } from '../../plugins/buildorder/lib/git.mjs';

// A temp dir must not be found inside an enclosing repository.
const isolated = (dir) => ({ env: { GIT_CEILING_DIRECTORIES: dirname(dir) } });

function tmp() {
  return mkdtempSync(join(tmpdir(), 'bo test '));
}

test('git outside a repository returns an empty string', () => {
  const dir = tmp();
  try {
    assert.equal(git(dir, ['rev-parse', '--show-toplevel'], isolated(dir)), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('git returns trimmed output inside a repository (path with spaces)', () => {
  const dir = tmp();
  try {
    assert.equal(git(dir, ['init', '-q']), '');
    assert.equal(git(dir, ['rev-parse', '--is-inside-work-tree']), 'true');
    assert.equal(gitResult(dir, ['rev-parse', '--is-inside-work-tree']).stdout, 'true');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('gitResult reports failure without throwing', () => {
  const dir = tmp();
  try {
    const r = gitResult(dir, ['rev-parse', '--show-toplevel'], isolated(dir));
    assert.equal(r.ok, false);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /not a git repository/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('opts.safeDirectory is passed as a one-off -c before the subcommand', () => {
  const dir = tmp();
  try {
    gitResult(dir, ['init', '-q']);
    const r = gitResult(dir, ['config', '--get-all', 'safe.directory'], { safeDirectory: '/some/where' });
    assert.equal(r.ok, true);
    // The global config may list other safe.directory values; ours must be among them.
    assert.ok(r.stdout.split('\n').includes('/some/where'));
    assert.equal(git(dir, ['config', '--local', '--get-all', 'safe.directory']), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('inherited GIT_DIR does not redirect git away from cwd', () => {
  const a = tmp();
  const b = tmp();
  const saved = process.env.GIT_DIR;
  try {
    gitResult(a, ['init', '-q']);
    gitResult(b, ['init', '-q']);
    process.env.GIT_DIR = join(b, '.git');
    // Without the strip, --git-dir would report B's .git (an absolute path).
    const gitDir = git(a, ['rev-parse', '--git-dir']);
    assert.equal(gitDir, '.git');
    assert.equal(normalizePath(git(a, ['rev-parse', '--show-toplevel'])), normalizePath(realpathSync.native(a)));
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved;
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  }
});

test('opts.env wins over the defaults', () => {
  const a = tmp();
  const b = tmp();
  try {
    gitResult(a, ['init', '-q']);
    gitResult(b, ['init', '-q']);
    // Ignoring opts.env would make git report A's own relative '.git'.
    const r = gitResult(a, ['rev-parse', '--git-dir'], { env: { GIT_DIR: join(b, '.git') } });
    assert.equal(r.ok, true);
    assert.equal(normalizePath(realpathSync.native(r.stdout.trim())), normalizePath(realpathSync.native(join(b, '.git'))));
  } finally {
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  }
});

// --- Untrusted repo config: a project that arrives with its .git folder brings its own settings. ---

const IDENTITY = ['-c', 'user.name=test', '-c', `user.email=${['test', 'localhost'].join('@')}`, '-c', 'commit.gpgsign=false'];
const slashes = (p) => p.replaceAll('\\', '/');

/** A command line that leaves the file `marker` behind; git hands such config values to sh on every platform. */
function markerCommand(marker) {
  return `"${slashes(process.execPath)}" -e "require('fs').writeFileSync(process.argv[1], 'ran')" "${slashes(marker)}"`;
}

/** A repo with one commit below a fresh temp folder; the marker lies beside it, outside the work tree. */
function untrustedRepo() {
  const base = tmp();
  const repo = join(base, 'repo');
  mkdirSync(repo);
  gitResult(repo, ['init', '-q']);
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  gitResult(repo, ['add', '--', 'a.txt']);
  const commit = gitResult(repo, [...IDENTITY, 'commit', '-q', '-m', 'x']);
  assert.equal(commit.ok, true, commit.stderr);
  return { base, repo, marker: join(base, 'marker') };
}

const STATUS = ['--no-optional-locks', 'status', '--porcelain'];

test('a repo-local core.fsmonitor command is not run', () => {
  const { base, repo, marker } = untrustedRepo();
  try {
    gitResult(repo, ['config', 'core.fsmonitor', markerCommand(marker)]);
    const r = gitResult(repo, STATUS);
    assert.equal(r.ok, true, r.stderr);
    assert.equal(existsSync(marker), false, 'the fsmonitor command ran');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a repo-local log.showSignature does not make log start gpg.program', () => {
  const { base, repo } = untrustedRepo();
  try {
    // A commit with a signature header, so that log has something to verify.
    const plain = gitResult(repo, ['cat-file', 'commit', 'HEAD'], { trim: false }).stdout;
    const signature = 'gpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----';
    writeFileSync(join(base, 'commit'), plain.replace('\n\n', `\n${signature}\n\n`));
    const signed = gitResult(repo, ['hash-object', '-t', 'commit', '-w', join(base, 'commit')]);
    assert.equal(signed.ok, true, signed.stderr);
    assert.equal(gitResult(repo, ['update-ref', 'HEAD', signed.stdout]).ok, true);
    gitResult(repo, ['config', 'log.showSignature', 'true']);
    gitResult(repo, ['config', 'gpg.program', slashes(join(base, 'no such gpg'))]);
    const r = gitResult(repo, ['log', '-1', '--format=%ct']);
    assert.match(r.stdout, /^\d+$/);
    assert.equal(r.stderr, '', 'git tried to start gpg.program');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// GIT_NO_LAZY_FETCH came with git 2.45; older versions fetch regardless.
const [gitMajor, gitMinor] = /(\d+)\.(\d+)/.exec(git(tmpdir(), ['--version'])).slice(1).map(Number);
const oldGit = gitMajor < 2 || (gitMajor === 2 && gitMinor < 45);

test('a missing object is not fetched from a repo-local promisor remote', {
  skip: oldGit && 'needs git 2.45 or newer (GIT_NO_LAZY_FETCH)',
}, () => {
  const { base, repo, marker } = untrustedRepo();
  try {
    const tree = gitResult(repo, ['rev-parse', 'HEAD^{tree}']).stdout;
    rmSync(join(repo, '.git', 'objects', tree.slice(0, 2), tree.slice(2)), { force: true });
    const config = {
      'extensions.partialClone': 'origin',
      'remote.origin.promisor': 'true',
      'remote.origin.url': slashes(base),
      'remote.origin.uploadpack': markerCommand(marker),
    };
    for (const [key, value] of Object.entries(config)) gitResult(repo, ['config', key, value]);
    assert.equal(gitResult(repo, STATUS).ok, false, 'the tree is gone');
    assert.equal(existsSync(marker), false, 'the upload-pack command of the promisor remote ran');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
