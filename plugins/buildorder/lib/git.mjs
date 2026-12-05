// Thin git wrapper: no shell, no output leaks to the terminal.
import { spawnSync } from 'node:child_process';

// Variables that would redirect git away from `cwd` (e.g. when running inside a git hook).
// The CLI always operates on the folder it is given, so they are removed for every call.
const REDIRECTING = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'];

// A repo's own config is not trusted: a project that arrives with its .git folder (zip, copied
// folder) brings one, and git starts the programs it names. These settings go into every call,
// where they win over the repo's:
// - core.fsmonitor: a command that status, diff, ls-files, add and commit run to ask for changed
//   files. Empty, not `false`: git before 2.36 takes any other value for the command.
// - log.showSignature: lets log hand a signed commit to gpg.program.
// Hooks and commit signing are left alone: `standard --apply` commits in the user's repo, where
// the user's own hooks and signing have to work.
const UNTRUSTED_CONFIG = ['-c', 'core.fsmonitor=', '-c', 'log.showSignature=false'];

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
 * Runs git and reports the outcome. Every call carries UNTRUSTED_CONFIG. `opts.safeDirectory` adds
 * a one-off `-c safe.directory=<path>` before the subcommand (nothing is persisted).
 * `opts.env` is merged last and wins over the defaults (inherited GIT_DIR, GIT_WORK_TREE and
 * GIT_INDEX_FILE are removed, LC_ALL=C and GIT_NO_LAZY_FETCH=1 are set before it is applied).
 * stdout is trimmed unless `opts.trim` is false (for `-z` listings, whose names may start or end
 * with blanks).
 */
export function gitResult(cwd, args, opts = {}) {
  const safe = opts.safeDirectory ? ['-c', `safe.directory=${opts.safeDirectory}`] : [];
  const r = spawnSync('git', [...UNTRUSTED_CONFIG, ...safe, ...args], {
    cwd,
    env: childEnv(opts.env),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    ok: !r.error && r.status === 0,
    stdout: opts.trim === false ? (r.stdout ?? '') : (r.stdout ?? '').trim(),
    stderr: (r.stderr ?? '').trim(),
  };
}

/** Trimmed stdout, or '' on any failure. */
export function git(cwd, args, opts = {}) {
  const r = gitResult(cwd, args, opts);
  return r.ok ? r.stdout : '';
}
