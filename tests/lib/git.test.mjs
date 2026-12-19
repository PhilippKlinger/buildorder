import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { normalizePath } from '../../plugins/buildorder/lib/paths.mjs';
import { findGit, git, gitResult, startsPrograms, UNTRUSTED, worktreeResult } from '../../plugins/buildorder/lib/git.mjs';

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

// --- Finding git: only fully qualified PATH folders, never the cwd (the inspected folder). ---

const has = (...files) => (file) => files.includes(file);
const raw = String.raw; // Windows paths with single backslashes

test('findGit takes the first PATH folder that holds git', () => {
  const exists = has('/usr/bin/git', '/bin/git');
  assert.equal(findGit({ path: '/opt/tools:/usr/bin:/bin', platform: 'linux', exists }), '/usr/bin/git');
  assert.equal(findGit({ path: '/opt/tools', platform: 'linux', exists }), null);
  assert.equal(findGit({ platform: 'linux', exists }), null);
});

test('findGit never looks at empty or relative PATH entries, which lead to the cwd', () => {
  const seen = [];
  const everywhere = (file) => seen.push(file) > 0; // a git "exists" wherever findGit looks
  assert.equal(findGit({ path: ':.:bin:./tools:../x:/usr/bin', platform: 'linux', exists: everywhere }), '/usr/bin/git');
  assert.deepEqual(seen, ['/usr/bin/git']);

  seen.length = 0;
  // `C:tools` hangs on the cwd of drive C, `\tools` on the current drive.
  const path = raw`;.;bin;.\tools;C:tools;\tools;C:\Program Files\Git\cmd`;
  const found = findGit({ path, pathExt: '.EXE', platform: 'win32', exists: everywhere });
  assert.equal(found, raw`C:\Program Files\Git\cmd\git.exe`);
  assert.deepEqual(seen, [found]);
});

test('findGit on Windows follows PATHEXT, limited to what starts without a shell', () => {
  const all = () => true;
  const win = (path, pathExt, exists = all) => findGit({ path, pathExt, platform: 'win32', exists });
  assert.equal(win(raw`C:\bin`, '.COM;.EXE;.BAT;.CMD'), raw`C:\bin\git.com`);
  assert.equal(win(raw`C:\bin`, '.CMD;.EXE;.COM'), raw`C:\bin\git.exe`);
  // A git.cmd cannot be started directly, so the search goes on to the next folder.
  const exists = has(raw`C:\shims\git.cmd`, raw`D:\Git\cmd\git.exe`);
  assert.equal(win(raw`C:\shims;D:\Git\cmd`, '.CMD;.EXE', exists), raw`D:\Git\cmd\git.exe`);
  // Without a usable PATHEXT: .com, then .exe.
  assert.equal(win(raw`C:\bin`, undefined, has(raw`C:\bin\git.exe`)), raw`C:\bin\git.exe`);
  assert.equal(win(raw`C:\bin`, '.BAT;.CMD'), raw`C:\bin\git.com`);
  // Quoted entries, forward slashes and UNC folders are fully qualified too.
  assert.equal(win(raw`"C:\my tools";C:\bin`, '.EXE', has(raw`C:\my tools\git.exe`)), raw`C:\my tools\git.exe`);
  assert.equal(win('C:/bin', '.EXE'), raw`C:\bin\git.exe`);
  assert.equal(win(raw`\\server\share\bin`, '.EXE'), raw`\\server\share\bin\git.exe`);
});

const gitModule = new URL('../../plugins/buildorder/lib/git.mjs', import.meta.url).href;

/** `gitResult(cwd, ['--version'])` in a fresh Node process whose PATH is `path`. */
function versionWithPath(path, cwd) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
  const code = `import { gitResult } from ${JSON.stringify(gitModule)};
    console.log(JSON.stringify(gitResult(process.argv[1], ['--version'])));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code, cwd], {
    env: { ...env, PATH: path }, encoding: 'utf8',
  });
  return JSON.parse(out);
}

const NO_GIT = { ok: false, code: null, stdout: '', stderr: '' };

test('without git on PATH every call is a plain failure', () => {
  const dir = tmp();
  try {
    assert.deepEqual(versionWithPath(dir, dir), NO_GIT);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a relative PATH entry is not searched from the folder git runs in', () => {
  const { PATH, PATHEXT } = process.env;
  const real = findGit({ path: PATH, pathExt: PATHEXT, platform: process.platform, exists: existsSync });
  assert.ok(real, 'git is on PATH');
  const folder = dirname(real);
  assert.equal(versionWithPath(folder, dirname(folder)).ok, true);
  // The same folder, named relative to the cwd of the call.
  assert.deepEqual(versionWithPath(basename(folder), dirname(folder)), NO_GIT);
});

// --- Filter drivers: status and diff run the clean command of a driver on changed files. Its name is
// free, so no fixed `-c` can switch it off; the working tree is read only when the user's own config
// holds the same entry. ---

/** `untrustedRepo` whose tracked file goes through the filter `x` and looks changed to git (same size). */
function filteredRepo() {
  const made = untrustedRepo();
  writeFileSync(join(made.repo, '.git', 'info', 'attributes'), '* filter=x\n');
  writeFileSync(join(made.repo, 'a.txt'), 'b\n');
  const global = join(made.base, 'gitconfig');
  writeFileSync(global, '');
  const env = { GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' };
  return { ...made, global, opts: { env } };
}

const setIn = (repo, file, key, value) => {
  const r = gitResult(repo, ['config', '--file', file, key, value]);
  assert.equal(r.ok, true, r.stderr);
};

for (const key of ['filter.x.clean', 'filter.x.process', 'lfs.extension.x.clean']) {
  test(`worktreeResult reads nothing when the repo's own config sets ${key}`, () => {
    const { base, repo, marker, opts } = filteredRepo();
    try {
      gitResult(repo, ['config', key, markerCommand(marker)]);
      assert.equal(startsPrograms(repo, opts), true);
      const r = worktreeResult(repo, STATUS, opts);
      assert.deepEqual(r, { ok: false, untrusted: true, stdout: '', stderr: UNTRUSTED });
      assert.equal(existsSync(marker), false, 'the filter command ran');
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
}

test('a filter from an included file or the worktree config counts as the repo\'s own', () => {
  const { base, repo, opts } = filteredRepo();
  try {
    setIn(repo, join(base, 'extra'), 'filter.x.clean', 'cat');
    gitResult(repo, ['config', 'include.path', slashes(join(base, 'extra'))]);
    assert.equal(startsPrograms(repo, opts), true);
    gitResult(repo, ['config', '--unset', 'include.path']);
    assert.equal(startsPrograms(repo, opts), false);
    gitResult(repo, ['config', 'extensions.worktreeConfig', 'true']);
    gitResult(repo, ['config', '--worktree', 'filter.x.clean', 'cat']);
    assert.equal(startsPrograms(repo, opts), true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a filter that the user\'s global config holds with the same command is trusted', () => {
  const { base, repo, marker, global, opts } = filteredRepo();
  try {
    const command = markerCommand(marker);
    setIn(repo, global, 'filter.x.clean', command);
    assert.equal(startsPrograms(repo, opts), false, 'only the global config names it');
    gitResult(repo, ['config', 'filter.x.clean', command]);
    const r = worktreeResult(repo, STATUS, opts);
    assert.equal(r.ok, true, r.stderr);
    assert.equal(existsSync(marker), true, 'the trusted filter runs, as in the user\'s own git status');
    gitResult(repo, ['config', 'filter.x.clean', `${command} other`]);
    assert.equal(startsPrograms(repo, opts), true, 'another command under the same name');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('an empty filter command starts nothing and a plain repo is read as before', () => {
  const { base, repo, opts } = filteredRepo();
  try {
    assert.equal(worktreeResult(repo, STATUS, opts).stdout, 'M a.txt');
    gitResult(repo, ['config', 'filter.x.clean', '']);
    assert.equal(worktreeResult(repo, STATUS, opts).stdout, 'M a.txt');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a config that git cannot read is not trusted', () => {
  const { base, repo, opts } = filteredRepo();
  try {
    writeFileSync(join(repo, '.git', 'config'), '[filter "x"\n');
    assert.equal(startsPrograms(repo, opts), true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('status and diff do not enter submodules, whose own config is not checked', () => {
  const { base, repo, marker, opts } = filteredRepo();
  try {
    const sub = join(repo, 'sub');
    mkdirSync(sub);
    gitResult(sub, ['init', '-q']);
    writeFileSync(join(sub, 's.txt'), 's\n');
    gitResult(sub, ['add', '--', 's.txt']);
    gitResult(sub, [...IDENTITY, 'commit', '-q', '-m', 's']);
    const head = gitResult(sub, ['rev-parse', 'HEAD']).stdout;
    gitResult(repo, ['update-index', '--add', '--cacheinfo', `160000,${head},sub`]);
    writeFileSync(join(sub, '.git', 'info', 'attributes'), '* filter=x\n');
    writeFileSync(join(sub, 's.txt'), 't\n');
    gitResult(sub, ['config', 'filter.x.clean', markerCommand(marker)]);
    // The repo's own setting must not turn the look into the submodule back on.
    gitResult(repo, ['config', 'submodule.sub.ignore', 'none']);
    for (const args of [STATUS, ['diff', '--name-only']]) {
      const r = worktreeResult(repo, args, opts);
      assert.equal(r.ok, true, r.stderr);
      assert.equal(existsSync(marker), false, `git ${args.join(' ')} ran the filter of the submodule`);
    }
    gitResult(repo, STATUS, opts);
    assert.equal(existsSync(marker), true, 'control: a plain status does run it');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a filter command that ends in a newline is not taken for an empty one', () => {
  const { base, repo, marker, opts } = filteredRepo();
  try {
    gitResult(repo, ['config', 'filter.x.clean', `${markerCommand(marker)}\n`]);
    assert.equal(startsPrograms(repo, opts), true);
    assert.equal(worktreeResult(repo, STATUS, opts).untrusted, true);
    assert.equal(existsSync(marker), false, 'the filter command ran');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a config too large to read is not trusted', () => {
  const { base, repo, opts } = filteredRepo();
  try {
    writeFileSync(join(repo, '.git', 'config'), `[filter "big"]\n\tclean = ${'a'.repeat(33 * 1024 * 1024)}\n`, { flag: 'a' });
    assert.equal(startsPrograms(repo, opts), true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('diff does not rewrite the index, which would run the repo\'s post-index-change hook', () => {
  const { base, repo, marker } = untrustedRepo();
  try {
    const hook = join(repo, '.git', 'hooks', 'post-index-change');
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, `#!/bin/sh\n${markerCommand(marker)}\n`, { mode: 0o755 });
    const touch = () => utimesSync(join(repo, 'a.txt'), new Date(0), new Date(0)); // new time, same content
    touch();
    assert.equal(gitResult(repo, ['--no-optional-locks', 'diff', '--text']).ok, true);
    assert.equal(existsSync(marker), false, 'the hook ran');
    execFileSync('git', ['diff'], { cwd: repo });
    assert.equal(existsSync(marker), true, 'control: a plain diff does run it');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('diff shows a moved submodule by commit and does not run its diff.external', () => {
  const { base, repo, marker, opts } = filteredRepo();
  try {
    const sub = join(repo, 'sub');
    mkdirSync(sub);
    gitResult(sub, ['init', '-q']);
    const commitIn = (text) => {
      writeFileSync(join(sub, 's.txt'), text);
      gitResult(sub, ['add', '--', 's.txt']);
      gitResult(sub, [...IDENTITY, 'commit', '-q', '-m', 's']);
      return gitResult(sub, ['rev-parse', 'HEAD']).stdout;
    };
    const first = commitIn('one\n');
    gitResult(repo, ['update-index', '--add', '--cacheinfo', `160000,${first},sub`]);
    const second = commitIn('two\n');
    gitResult(sub, ['config', 'diff.external', markerCommand(marker)]);
    gitResult(repo, ['config', 'diff.submodule', 'diff']);
    const r = worktreeResult(repo, ['diff', '--no-ext-diff', '--', 'sub'], opts);
    assert.match(r.stdout, new RegExp(`\\+Subproject commit ${second}`));
    assert.equal(existsSync(marker), false, 'diff.external of the submodule ran');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
