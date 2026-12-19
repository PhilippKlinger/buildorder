// Thin git wrapper: no shell, no output leaks to the terminal.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';

// Variables that would redirect git away from `cwd` (e.g. when running inside a git hook).
// The CLI always operates on the folder it is given, so they are removed for every call.
const REDIRECTING = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'];

// A repo's own config is not trusted: a project that arrives with its .git folder (zip, copied
// folder) brings one, and git starts the programs it names. These settings go into every call,
// where they win over the repo's:
// - core.fsmonitor: a command that status, diff, ls-files, add and commit run to ask for changed
//   files. Empty, not `false`: git before 2.36 takes any other value for the command.
// - log.showSignature: lets log hand a signed commit to gpg.program.
// - diff.autoRefreshIndex: lets diff rewrite the index, which runs the post-index-change hook.
// - diff.submodule: `diff` starts a second git diff inside a moved submodule, under its own config.
// Filter drivers have free names and cannot be set here: worktreeResult checks them.
// Hooks and commit signing are left alone: `standard --apply` commits in the user's repo, where
// the user's own hooks and signing have to work.
const UNTRUSTED_CONFIG = [
  '-c', 'core.fsmonitor=', '-c', 'log.showSignature=false',
  '-c', 'diff.autoRefreshIndex=false', '-c', 'diff.submodule=short',
];

// What Node starts without a shell on Windows (libuv tries exactly these two).
const DIRECT = ['.com', '.exe'];

/**
 * The first git in the fully qualified folders of `path`, or null. Spawning the bare name `git`
 * would leave the search to Node, and on Windows that search starts in the cwd of the call, the
 * inspected folder (libuv, search_path in src/win/process.c). Empty and relative entries lead
 * there too and are passed over. On Windows `pathExt` gives the order of the extensions.
 */
export function findGit({ path = '', pathExt = '', platform, exists }) {
  const windows = platform === 'win32';
  const { join } = windows ? win32 : posix;
  const qualified = windows ? /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/])/i : /^\//;
  const listed = pathExt.toLowerCase().split(';').filter((ext) => DIRECT.includes(ext));
  const names = windows ? (listed.length ? listed : DIRECT).map((ext) => `git${ext}`) : ['git'];
  for (const entry of path.split(windows ? ';' : ':')) {
    const dir = windows ? entry.replace(/^"(.*)"$/, '$1') : entry;
    if (!qualified.test(dir)) continue;
    for (const name of names) {
      const file = join(dir, name);
      if (exists(file)) return file;
    }
  }
  return null;
}

function isProgram(file) {
  try {
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
    if (process.platform !== 'win32') accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

let gitPath; // looked up once per process; null when no PATH folder holds git

function gitProgram() {
  if (gitPath === undefined) {
    const { PATH, PATHEXT } = process.env;
    gitPath = findGit({ path: PATH, pathExt: PATHEXT, platform: process.platform, exists: isProgram });
  }
  return gitPath;
}

function childEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    // Windows environment names are case-insensitive.
    if (!REDIRECTING.includes(k.toUpperCase())) env[k] = v;
  }
  env.LC_ALL = 'C'; // stable, English messages
  // No fetch of a missing object from the repo's promisor remote (git 2.45 and newer): it would
  // start remote.<name>.uploadpack, core.sshCommand or a credential helper, and reach the network.
  env.GIT_NO_LAZY_FETCH = '1';
  return { ...env, ...extra }; // an explicit caller choice wins
}

/**
 * Runs the git that `findGit` found and reports the outcome; without one, every call fails.
 * Every call carries UNTRUSTED_CONFIG. `opts.safeDirectory` adds a one-off
 * `-c safe.directory=<path>` before the subcommand (nothing is persisted).
 * `opts.env` is merged last and wins over the defaults (inherited GIT_DIR, GIT_WORK_TREE and
 * GIT_INDEX_FILE are removed, LC_ALL=C and GIT_NO_LAZY_FETCH=1 are set before it is applied).
 * stdout is trimmed unless `opts.trim` is false (for `-z` listings, whose names may start or end
 * with blanks).
 */
export function gitResult(cwd, args, opts = {}) {
  const program = gitProgram();
  if (program === null) return { ok: false, code: null, stdout: '', stderr: '' }; // as a spawn that finds no git
  const safe = opts.safeDirectory ? ['-c', `safe.directory=${opts.safeDirectory}`] : [];
  const r = spawnSync(program, [...UNTRUSTED_CONFIG, ...safe, ...args], {
    cwd,
    env: childEnv(opts.env),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    ok: !r.error && r.status === 0,
    code: r.error ? null : r.status, // null: git did not start, was killed or wrote too much
    stdout: opts.trim === false ? (r.stdout ?? '') : (r.stdout ?? '').trim(),
    stderr: (r.stderr ?? '').trim(),
  };
}

/** Trimmed stdout, or '' on any failure. */
export function git(cwd, args, opts = {}) {
  const r = gitResult(cwd, args, opts);
  return r.ok ? r.stdout : '';
}

/** What a caller shows instead of the changes of a repo that `startsPrograms`. */
export const UNTRUSTED = "the repo's own git config starts programs (a filter driver) that your global git config does not know";

/**
 * Whether reading the working tree at `cwd` would start a program that only the repo's own config names:
 * status and diff run `filter.<name>.clean` or `.process` on changed files, and git-lfs runs
 * `lfs.extension.<name>.clean`. The names are free, so UNTRUSTED_CONFIG cannot switch them off.
 * An entry counts as trusted when the user's global or system config holds the same command under the
 * same name. A config that cannot be read is not trusted (nor is any with git before 2.26, which has no
 * --show-scope).
 */
export function startsPrograms(cwd, opts = {}) {
  const r = gitResult(cwd, ['config', '--show-scope', '-z', '--includes', '--get-regexp',
    '^(filter|lfs\\.extension)\\..*\\.(clean|process)$'], { ...opts, trim: false });
  if (gitProgram() === null) return false; // nothing can run
  // Only a silent exit 1 means "no such entry"; any other failure proves nothing.
  if (!r.ok) return r.code !== 1 || r.stderr !== '';
  const users = new Set();
  const own = [];
  // `<scope> NUL <key> LF <value> NUL`, repeated.
  const tokens = r.stdout.split('\0');
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const entry = tokens[i + 1];
    if (['system', 'global', 'command'].includes(tokens[i])) users.add(entry);
    // Only an empty command starts nothing. The value follows the first LF and may end in one itself.
    else if (entry.indexOf('\n') !== entry.length - 1) own.push(entry);
  }
  return own.some((entry) => !users.has(entry));
}

/**
 * gitResult for `status` and `diff`, the commands that read the working tree. In a repo that
 * `startsPrograms` nothing runs: the result is `{ ok: false, untrusted: true }` with UNTRUSTED as stderr.
 * Submodules are compared by commit only: git would run status inside them, under their own config.
 */
export function worktreeResult(cwd, args, opts = {}) {
  if (startsPrograms(cwd, opts)) return { ok: false, untrusted: true, stdout: '', stderr: UNTRUSTED };
  const at = args.findIndex((a) => a === 'status' || a === 'diff') + 1;
  return gitResult(cwd, args.toSpliced(at, 0, '--ignore-submodules=dirty'), opts);
}
