// The repository variables of the deploy workflows end up in a command on the server or in an lftp script.
// These tests run the real step scripts in bash, with `ssh` and `lftp` replaced by a recorder.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cleanup, tmp } from '../helpers/cli.mjs';
import { repoRoot } from '../helpers/repo.mjs';

after(cleanup);

const WORKFLOWS = join(repoRoot, 'plugins', 'buildorder', 'templates', 'repo', 'docker-cicd', 'github', 'workflows');

/** The bash to run: on Windows the one of Git, because `bash` on the PATH may be the WSL launcher. */
function findBash() {
  if (process.platform !== 'win32') return 'bash';
  const exe = resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..', 'bin', 'bash.exe');
  return existsSync(exe) ? exe : null;
}
const BASH = findBash();
const skip = BASH ? false : 'no Git Bash found';

/** The `run: |` script of the step called `name`, without its indentation. */
function stepScript(file, name) {
  const lines = readFileSync(join(WORKFLOWS, file), 'utf8').split(/\r?\n/);
  const step = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.ok(step >= 0, `no step ${name} in ${file}`);
  const start = lines.findIndex((l, i) => i > step && l.trim() === 'run: |') + 1;
  const indent = lines[start].search(/\S/);
  const end = lines.findIndex((l, i) => i > start && l.trim() !== '' && l.search(/\S/) < indent);
  return lines.slice(start, end < 0 ? undefined : end).map((l) => l.slice(indent)).join('\n');
}

const cwd = tmp('deploy variables');

/** Runs a step with `env`; `sent` is the last argument `ssh` or `lftp` got, null when neither was called. */
function runStep(file, name, env) {
  const sent = join(cwd, 'sent.txt');
  rmSync(sent, { force: true });
  const recorder = 'ssh() { printf "%s" "${@: -1}" > sent.txt; }\nlftp() { ssh "$@"; }\n';
  const r = spawnSync(BASH, ['-c', recorder + stepScript(file, name)], {
    cwd, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: '/tmp/runner', ...env },
  });
  return { status: r.status, output: r.stdout + r.stderr, sent: existsSync(sent) ? readFileSync(sent, 'utf8') : null };
}

/** Bash accepts `script` (it is only parsed, never run). */
const parses = (script) => spawnSync(BASH, ['-n'], { input: script, encoding: 'utf8' }).status === 0;

const requiredEnv = (value) =>
  runStep('deployment.yml', 'Verify server prerequisites and runtime configuration', { DEPLOY_PATH: '/srv/app', REQUIRED_ENV: value });
const readiness = (value) => runStep('deployment.yml', 'Start the stack and check readiness', {
  DEPLOY_PATH: '/srv/app', COMPOSE_FILE: 'docker-compose.prod.yaml', IMAGES: 'APP_IMAGE=ghcr.io/o/app:sha', READINESS_URLS: value,
});
const keep = (value) => runStep('deployment-webspace.yml', 'Upload (index.html last, so no page points to missing assets)', {
  WEBSPACE_PATH: '/htdocs', LFTP_PASSWORD: '', WEBSPACE_DELETE: '', WEBSPACE_KEEP: value,
});

function refused(result, variable) {
  assert.notEqual(result.status, 0, result.sent ?? result.output);
  assert.equal(result.sent, null, 'nothing reaches the server');
  assert.match(result.output, new RegExp(`::error::${variable}`));
}

test('REQUIRED_ENV: names reach the server, anything else stops the deploy before ssh', { skip }, () => {
  for (const [value, list] of [['', ''], ['SECRET_KEY DB_URL2', 'SECRET_KEY DB_URL2'], ['app.key MY-KEY', 'app.key MY-KEY'], ['SECRET_KEY\r\nDB_URL2\n', 'SECRET_KEY DB_URL2']]) {
    const r = requiredEnv(value);
    assert.equal(r.status, 0, r.output);
    assert.match(r.sent, new RegExp(`for NAME in ${list} *; do`));
    assert.ok(parses(r.sent), r.sent);
  }
  for (const value of ['A; touch pwned; for X in B', 'A $(id)', 'A `id`', 'A*', "A'", 'A|B', 'A\nB; do id; done #']) refused(requiredEnv(value), 'REQUIRED_ENV');
});

test('READINESS_URLS: URLs reach the server quoted, anything else stops the deploy before ssh', { skip }, () => {
  const urls = ['http://localhost:8000/healthz/?full=1&x=%20y', 'https://[::1]:8443/ok', 'localhost:8000/healthz', 'HTTP://127.0.0.1/ok',
    'http://localhost:{8000,8001}/a!b*'];
  for (const value of [urls.join('\n'), urls.join(' '), `${urls.join('\r\n')}\r\n`]) {
    const r = readiness(value);
    assert.equal(r.status, 0, r.output);
    for (const url of urls) assert.ok(r.sent.includes(`'${url}'`), r.sent);
    assert.ok(parses(r.sent), r.sent);
  }
  // Quoted, `{a,b}` is expanded by curl: without --fail-early it reports only the last target.
  assert.match(readiness(urls[0]).sent, /curl --fail --fail-early --proto '=http,https' /);
  const none = readiness('');
  assert.equal(none.status, 0, none.output);
  assert.ok(parses(none.sent), none.sent);
  for (const value of ['http://a/; touch pwned', 'http://a/$(id)', 'http://a/`id`', "http://a/'; id; '", 'http://a/"', '-o/tmp/x', 'http://a/ok\n$(id)']) {
    refused(readiness(value), 'READINESS_URLS');
  }
});

test('WEBSPACE_KEEP: globs reach lftp, anything else stops the upload before lftp', { skip }, () => {
  const r = keep('uploads/* .well-known/ stats-20[0-9]?.html *~ [^a],b=1%');
  assert.equal(r.status, 0, r.output);
  assert.match(r.sent, /--exclude-glob uploads\/\* --exclude-glob \.well-known\/ --exclude-glob stats-20\[0-9\]\?\.html --exclude-glob \*~ --exclude-glob \[\^a\],b=1% /);
  const none = keep('');
  assert.equal(none.status, 0, none.output);
  assert.doesNotMatch(none.sent, /--exclude-glob/);
  for (const value of ['a; !id', 'a\n!id', '$(id)', '`id`', "a'", 'a"', 'a|b', 'a&', 'a\\']) refused(keep(value), 'WEBSPACE_KEEP');
});
