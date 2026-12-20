import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, commitAll, gitIn, ownFilter, tempDir, write } from '../helpers/cli.mjs';
import { runHook } from '../helpers/hooks.mjs';
import { fakeSecret, gitInit, makeWorkspace } from '../helpers/workspace.mjs';

after(cleanup);

function commit(command, { cwd, env, tool = 'Bash' } = {}) {
  const input = { session_id: 's1', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } };
  if (cwd !== undefined) input.cwd = cwd;
  return runHook('secret', input, { cwd, env });
}

function assertDeny(res) {
  assert.equal(res.json?.hookSpecificOutput?.permissionDecision, 'deny', res.stdout);
  return res.json.hookSpecificOutput.permissionDecisionReason;
}

const assertSilent = (res) => assert.equal(res.stdout, '');

/** A workspace with a repo `app/` holding the given files, staged. */
function staged(files) {
  const root = makeWorkspace();
  const app = join(root, 'app');
  write(app, files);
  gitIn(app, 'add', '-A');
  return { root, app };
}

const awsLine = () => `const k = '${fakeSecret('aws')}';\n`;

test('denies a staged AWS key and masks it', () => {
  const key = fakeSecret('aws');
  const { app } = staged({ 'src/a.js': `const a = 1;\nconst b = 2;\nconst k = '${key}';\n` });
  const text = assertDeny(commit('git commit -m x', { cwd: app }));
  assert.match(text, /src\/a\.js:3 AWS Access Key AKIA\.\.\./);
  assert.ok(!text.includes(key));
});

test('denies a staged .env file by name', () => {
  const { app } = staged({ '.env': 'PORT=3000\n' });
  assert.match(assertDeny(commit('git commit -m x', { cwd: app })), /\.env/);
});

test('denies a Django SECRET_KEY', () => {
  const { app } = staged({ 'settings.py': `SECRET_KEY = '${fakeSecret('django')}'\n` });
  assert.match(assertDeny(commit('git commit -m x', { cwd: app })), /settings\.py:1 Django SECRET_KEY/);
});

test('denies a quoted JSON password', () => {
  const { app } = staged({ 'config.json': `{\n  "password": "${fakeSecret('password')}"\n}\n` });
  assert.match(assertDeny(commit('git commit -m x', { cwd: app })), /config\.json:2 Password/);
});

test('allows clean code, placeholders and environment lookups', () => {
  const { app } = staged({
    'a.py': "SECRET_KEY = os.getenv('DJANGO_SECRET_KEY')\npassword = \"change-me-please\"\n",
    'b.js': 'const t = process.env.GITHUB_TOKEN;\nconsole.log("hi");\n',
  });
  assertSilent(commit('git commit -m x', { cwd: app }));
});

test('allows .env.example', () => {
  const { app } = staged({ '.env.example': 'PORT=3000\n' });
  assertSilent(commit('git commit -m x', { cwd: app }));
});

test('removing a secret line is not a finding, only added lines count', () => {
  const root = makeWorkspace();
  const app = join(root, 'app');
  write(app, { 'a.js': awsLine() });
  commitAll(app);
  write(app, { 'a.js': 'const k = process.env.K;\n' });
  gitIn(app, 'add', '-A');
  assertSilent(commit('git commit -m x', { cwd: app }));
});

test('ignores other git commands', () => {
  const { app } = staged({ 'a.js': awsLine() });
  assertSilent(commit('git status', { cwd: app }));
  assertSilent(commit('git add -A', { cwd: app }));
});

test('git -C with a path containing spaces', () => {
  const root = makeWorkspace({ repos: [{ path: 'my app' }] });
  const dir = join(root, 'my app');
  gitInit(dir);
  write(dir, { 'a.js': awsLine() });
  gitIn(dir, 'add', '-A');
  assertDeny(commit(`git -C "${dir}" commit -m x`, { cwd: root }));
});

test('git -C with a path containing & or ; still scans, other git commands still pass', () => {
  for (const name of ['R&D', 'a;b']) {
    const root = makeWorkspace({ repos: [{ path: name }] });
    const dir = join(root, name);
    gitInit(dir);
    write(dir, { 'a.js': awsLine() });
    gitIn(dir, 'add', '-A');
    assert.match(assertDeny(commit(`git -C "${dir}" commit -m x`, { cwd: root })), /a\.js:1 AWS Access Key/, name);
    assertSilent(commit(`git -C "${dir}" status`, { cwd: root }));
  }
});

test('a leading cd decides the repo', () => {
  const { root } = staged({ 'a.js': awsLine() });
  assertDeny(commit('cd app && git commit -m x', { cwd: root }));
});


/** A workspace whose repo `app/` has one commit and the given files untracked on top of it. */
function untracked(files) {
  const root = makeWorkspace();
  const app = join(root, 'app');
  write(app, { 'keep.js': 'const a = 1;\n' });
  commitAll(app);
  write(app, files);
  return { root, app };
}

const UNTRACKED_NOTE = /\(untracked, git add may pick it up\)/;

test('git add before the commit: untracked files are scanned, since the add may pick them up', () => {
  const { root, app } = untracked({ 'src/config.js': awsLine() });
  const cases = [
    ['git add src/config.js && git commit -m x', app, 'Bash'],
    ['git add -A && git commit -m x', app, 'Bash'],
    ['cd app && git add . && git commit -m x', root, 'Bash'],
    ['git add -A; git commit -m x', app, 'PowerShell'],
  ];
  for (const [command, cwd, tool] of cases) {
    const text = assertDeny(commit(command, { cwd, tool }));
    assert.match(text, /- src\/config\.js:1 AWS Access Key AKIA\.\.\. \(untracked, git add may pick it up\)\n/, command);
    assert.match(text, /untracked files/, command);
    assert.ok(!text.includes(fakeSecret('aws')), command);
  }
});

test('git add before the commit: an untracked secret file is caught by name', () => {
  const { app } = untracked({ '.env': 'A=1\n' });
  const text = assertDeny(commit('git add -A && git commit -m x', { cwd: app }));
  assert.match(text, /- \.env is a secret file \(never commit it\) \(untracked, git add may pick it up\)/);
});

test('git add before the commit: untracked files of the whole repo count, not only below the folder', () => {
  const { app } = untracked({ 'other/a.js': awsLine(), 'sub/b.js': 'const k = 1;\n' });
  const text = assertDeny(commit('git add -A && git commit -m x', { cwd: join(app, 'sub') }));
  assert.match(text, /- other\/a\.js:1 AWS Access Key/);
});

test('git add before the commit: untracked UTF-16 files are scanned', () => {
  const { app } = untracked({});
  const body = awsLine();
  writeFileSync(join(app, 'u16le.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(body, 'utf16le')]));
  writeFileSync(join(app, 'bare16.txt'), Buffer.from(body, 'utf16le'));
  const text = assertDeny(commit('git add -A && git commit -m x', { cwd: app }));
  assert.match(text, /u16le\.txt:1 AWS Access Key/);
  assert.match(text, /bare16\.txt:1 AWS Access Key/);
});

test('git stage is git add: untracked files are scanned before the commit', () => {
  const { app } = untracked({ 'src/config.js': awsLine() });
  const cases = [
    ['git stage . && git commit -m x', 'Bash'],
    ['git stage -A; git commit -m x', 'PowerShell'],
    [`git stage . && git commit -m "it's x"`, 'Bash'], // message text route
  ];
  for (const [command, tool] of cases) {
    assert.match(assertDeny(commit(command, { cwd: app, tool })), /src\/config\.js:1 AWS Access Key AKIA\.\.\. \(untracked/, command);
  }
});

test('git add -f before the commit: ignored files are scanned too, plain git add leaves them out', () => {
  const root = makeWorkspace();
  const app = join(root, 'app');
  write(app, { '.gitignore': 'secret.js\n' });
  commitAll(app);
  write(app, { 'secret.js': awsLine() });
  const forced = [
    ['git add -f secret.js && git commit -m x', 'Bash'],
    ['git add --force secret.js && git commit -m x', 'Bash'],
    ['git add -Af && git commit -m x', 'Bash'],
    ['git stage -f secret.js; git commit -m x', 'PowerShell'],
    [`git add -f secret.js && git commit -m "it's x"`, 'Bash'], // message text route
  ];
  for (const [command, tool] of forced) {
    assert.match(assertDeny(commit(command, { cwd: app, tool })), /secret\.js:1 AWS Access Key AKIA\.\.\. \(untracked/, command);
  }
  assertSilent(commit('git add . && git commit -m x', { cwd: app }));
  assertSilent(commit('git add -A && git commit -m x', { cwd: app }));
});

test('git add before the commit: an untracked name with a leading space is read as it is', () => {
  const { app } = untracked({ ' lead.js': 'const a = 1;\n' });
  assertSilent(commit('git add -A && git commit -m x', { cwd: app }));
});

test('git add before the commit: untracked files over the size budget are denied, not skipped', () => {
  const { app } = untracked({});
  writeFileSync(join(app, 'big.bin'), Buffer.alloc(33 * 1024 * 1024));
  assert.match(assertDeny(commit('git add -A && git commit -m x', { cwd: app })), /too large to check/);
});

test('without a git add first, untracked files are not part of the commit and not scanned', () => {
  const { app } = untracked({ 'src/config.js': awsLine(), '.env': 'A=1\n' });
  assertSilent(commit('git commit -m x', { cwd: app }));
  assertSilent(commit('git commit -am x', { cwd: app }));
});

test('a command that creates or restores files before the commit is denied, the guard cannot see them yet', () => {
  const root = makeWorkspace();
  const app = join(root, 'app');
  write(app, { '.env.example': 'PORT=3000\n' });
  commitAll(app);
  // .env is not on disk when the hook runs: each of these would create or restore it, then commit it.
  for (const command of [
    'cp .env.example .env && git add -A && git commit -m x',
    'node gen.mjs && git add . && git commit -m x',
    'git stash pop && git commit -am x',
    'git mv .env.example .env && git commit -am x',
  ]) {
    assert.match(assertDeny(commit(command, { cwd: app })), /may create files that were not checked/, command);
  }
  // Controls: add and commit alone pass in the clean repo, and are denied once .env is on disk.
  assertSilent(commit('git add . && git commit -m x', { cwd: app }));
  write(app, { '.env': 'PORT=3000\n' });
  assert.match(assertDeny(commit('git add . && git commit -m x', { cwd: app })), /\.env is a secret file/);
});

test('git add before the commit: ignored and clean untracked files pass', () => {
  const root = makeWorkspace();
  const app = join(root, 'app');
  write(app, { '.gitignore': 'secret.js\n.env\n' });
  commitAll(app);
  write(app, { 'secret.js': awsLine(), '.env': 'A=1\n', 'clean.js': 'const t = process.env.TOKEN;\n' });
  assertSilent(commit('git add -A && git commit -m x', { cwd: app }));
});

test('unstaged changes of tracked files are checked on every commit (-a, -am, pathspec, plain)', () => {
  const root = makeWorkspace();
  const app = join(root, 'app');
  write(app, { 'a.js': 'const k = 1;\n' });
  commitAll(app);
  write(app, { 'a.js': awsLine() });
  for (const args of ['-m x', '-a -m x', '-am x', '--all -m x', '-va', 'a.js -m x', '--only a.js -m x', '-i a.js -m x']) {
    const text = assertDeny(commit(`git commit ${args}`, { cwd: app }));
    assert.match(text, /a\.js:1 AWS Access Key/, args);
    assert.match(text, /staged or unstaged/, args);
  }
});

test('a tracked .env that is modified is caught', () => {
  const root = makeWorkspace();
  const app = join(root, 'app');
  write(app, { '.env': 'A=1\n' });
  commitAll(app);
  write(app, { '.env': 'A=2\n' });
  assert.match(assertDeny(commit('git commit -am x', { cwd: app })), /\.env/);
});

test('scans UTF-16 files and files marked -diff in .gitattributes', () => {
  const root = makeWorkspace();
  const app = join(root, 'app');
  const body = awsLine();
  writeFileSync(join(app, 'u16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(body, 'utf16le')]));
  write(app, { '.gitattributes': '*.dat -diff\n', 'b.dat': body });
  gitIn(app, 'add', '-A');
  const text = assertDeny(commit('git commit -m x', { cwd: app }));
  assert.match(text, /b\.dat:1 AWS Access Key/);
  assert.match(text, /u16\.txt:\d+ AWS Access Key/);
});

test('diff.relative in the user config does not hide changes outside the folder', () => {
  const { app } = staged({ 'other/a.js': awsLine(), 'sub/b.js': 'const k = 1;\n' });
  const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'diff.relative', GIT_CONFIG_VALUE_0: 'true' };
  assert.match(assertDeny(commit('git commit -m x', { cwd: join(app, 'sub'), env })), /other\/a\.js:1 AWS/);
});

test('a finding in a file whose name has a space is reported cleanly', () => {
  const { app } = staged({ 'my dir/a b.js': awsLine() });
  assert.match(assertDeny(commit('git commit -m x', { cwd: app })), /- my dir\/a b\.js:1 AWS Access Key AKIA\.\.\.\n/);
});

test('started in repo: cwd and CLAUDE_PROJECT_DIR are the repo, still denies', () => {
  const { app } = staged({ 'a.js': awsLine() });
  assertDeny(commit('git commit -m x', { cwd: app, env: { CLAUDE_PROJECT_DIR: app } }));
});

test('repo outside any workspace is silent', () => {
  const root = makeWorkspace();
  const other = gitInit(tempDir('other'));
  write(other, { 'a.js': awsLine() });
  gitIn(other, 'add', '-A');
  assertSilent(commit('git commit -m x', { cwd: other }));
});

test('an unclear target is denied with the hint', () => {
  const { app } = staged({ 'a.js': 'const k = 1;\n' });
  const text = assertDeny(commit('GIT_DIR=x git commit -m x', { cwd: app }));
  assert.match(text, /git -C <path> commit -m/);
  assert.match(text, /-F <file>/);
});

test('fails closed when the diff cannot be read', () => {
  const root = makeWorkspace();
  const plain = join(root, 'plain');
  mkdirSync(plain, { recursive: true });
  assert.match(assertDeny(commit('git commit -m x', { cwd: plain })), /could not be read/);
});

test('reports at most 10 findings and says how many were left out', () => {
  const lines = Array.from({ length: 13 }, (_, i) => `const k${i} = '${fakeSecret('aws')}';`).join('\n');
  const { app } = staged({ 'a.js': lines + '\n' });
  const text = assertDeny(commit('git commit -m x', { cwd: app }));
  assert.equal(text.match(/a\.js:\d+ AWS Access Key/g).length, 10);
  assert.match(text, /3 more/);
  assert.ok(!text.includes(fakeSecret('aws')));
});

test('file names with spaces and non-ASCII characters are reported as they are', () => {
  const dir = 'my dir/' + String.fromCharCode(0xe4);
  const { app } = staged({ [dir + '/.env']: 'A=1\n' });
  assert.ok(assertDeny(commit('git commit -m x', { cwd: app })).includes(dir + '/.env'));
});

test('denies a commit in a repo whose own config sets a filter command, without running it', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  commitAll(app);
  const marker = ownFilter(app, 'a.js');
  const text = assertDeny(commit('git commit -am x', { cwd: app }));
  assert.match(text, /own git config starts programs/);
  assert.match(text, /only the user decides/);
  assert.equal(existsSync(marker), false, 'the filter command ran');
});

test('allows the commit when the global git config holds the same filter command', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  commitAll(app);
  const marker = ownFilter(app, 'a.js');
  const global = join(tempDir('global'), 'gitconfig');
  gitIn(app, 'config', '--file', global, 'filter.x.clean', gitIn(app, 'config', 'filter.x.clean').trim());
  assertSilent(commit('git commit -am x', { cwd: app, env: { GIT_CONFIG_GLOBAL: global } }));
  assert.equal(existsSync(marker), true, 'the trusted filter runs');
});

test('denies a commit whose message runs a command that may write files', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  for (const command of [
    'git commit -am "$(sh mk.sh)"',
    'git commit -am `sh mk.sh`',
    'git commit -a -F <(sh mk.sh)',
    'git commit -am "${ sh mk.sh; }"',
    'git commit -a -F - <<EOF\n$(sh mk.sh)\nEOF',
    "git commit -m \"it's\" -m \"$(sh mk.sh)\" -m \"it's\"",
    "git commit -am \"$(cat <<'EOF'\nx\nEOF\nsh mk.sh)\"",
  ]) {
    assert.match(assertDeny(commit(command, { cwd: app })), /may create files/, command);
  }
  for (const command of ['git commit -am (sh mk.ps1)', 'git commit -am "$(sh mk.ps1)"', "git commit -am \"a @'\n$(sh mk.ps1)\n'@\""]) {
    assert.match(assertDeny(commit(command, { cwd: app, tool: 'PowerShell' })), /may create files/, command);
  }
});

test('allows literal message text that only looks like a command', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  for (const command of [
    "git commit -m \"$(cat <<'EOF'\nfix: run `x` and $(y)\n\nit's fine\nEOF\n)\"",
    "git commit -m 'title' -m \"$(cat <<'EOF'\nbody with `x`\nEOF\n)\" && echo $(date)",
    "git commit -F - <<'EOF'\nfix: `x`\nEOF",
    "git commit -m 'fix: `x` and $(y)'",
    'git commit -m "costs $HOME"',
  ]) assertSilent(commit(command, { cwd: app }));
  for (const command of ["git commit -m @'\nfix(x): `y` $(z)\n'@", "git commit -m 'fix(x): y'", 'git commit -m "a`nb"']) {
    assertSilent(commit(command, { cwd: app, tool: 'PowerShell' }));
  }
});

test('names the real reason when another command runs before the commit', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  for (const command of ['npm test && git commit -m x', "npm test && git commit -m \"$(cat <<'EOF'\nx\nEOF\n)\""]) {
    const text = assertDeny(commit(command, { cwd: app }));
    assert.match(text, /may create files/);
    assert.doesNotMatch(text, /which repo/);
  }
});

test('explains a commit that a partial clone cannot show', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  commitAll(app);
  const blob = gitIn(app, 'rev-parse', 'HEAD:a.js').trim();
  write(app, { 'a.js': 'const a = 2;\n' });
  gitIn(app, 'add', '-A');
  gitIn(app, 'config', 'extensions.partialClone', 'origin');
  gitIn(app, 'config', 'remote.origin.promisor', 'true');
  gitIn(app, 'config', 'remote.origin.url', join(app, 'nowhere'));
  rmSync(join(app, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true });
  const text = assertDeny(commit('git commit -m x', { cwd: app }));
  assert.match(text, /could not be read/);
  assert.match(text, /partial clone.*git diff --cached/);
});

test('denies every commit text outside the known message forms', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  for (const command of [
    "git commit -am \"$(cat <<'EOF'\nx\nEOF\nsh mk.sh\nEOF\n)\"", // the heredoc ends at the first EOF
    "git commit -am \"$(cat <<'EOF'\nx\nEOF\r\nsh mk.sh\nEOF\n)\"",
    'git commit -am $\\\n(sh mk.sh)',
    'git commit -am "$\\\n(sh mk.sh)"',
    'git commit -am "${\\\n sh mk.sh; }"',
    'git commit -am x & sh mk.sh',
    'git commit -am x && true & sh mk.sh',
    'git commit -am x | sh mk.sh',
    'git commit -am x | tail -3 & sh mk.sh',
    'git commit -aF =(sh mk.sh)',
    'git commit -am "$(cat <<EOF\n$(sh mk.sh)\nEOF\n)"',
  ]) assert.match(assertDeny(commit(command, { cwd: app })), /may create files/, command);
  for (const command of [
    'git commit -am x,\n(./mk.ps1)',
    "git commit -am @'\nx\n'@(./mk.ps1)\n'@ '",
    "git commit -am @'\nx\n\u2019@ (./mk.ps1)\n'@",
    "git commit -am @'\nx\r'@ (./mk.ps1)\n'@",
    'git commit -am "x\u201d (./mk.ps1) -m \u201cy"',
    "git commit -am 'x\u2019 (./mk.ps1) -m \u2018y'",
    'git commit -am @"\n$(./mk.ps1)\n"@',
  ]) assert.match(assertDeny(commit(command, { cwd: app, tool: 'PowerShell' })), /may create files/, command);
});

test('allows ordinary messages of both shells', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  for (const command of [
    'git commit -m "$(cat <<EOF\nfix: plain text\nEOF\n)"',
    'git commit -m "$(cat <<"EOF"\nfix: `x`\nEOF\n)"',
    'git commit -m "fix(x): rename \\`foo\\` in ${HOME}" 2>&1 | tail -3',
    "git commit -m 'it'\\''s fine' && echo ok",
    "git commit -m $'a\\nb' -- *.js",
    'git commit \\\n  -m "fix(x): y"',
    'git commit -m "café “new” (draft)" >/dev/null; echo $(date)',
  ]) assertSilent(commit(command, { cwd: app }));
  for (const command of [
    'git commit -m @"\nfix(x): $name\n"@',
    "git commit -m @'\r\nfix(x): y\r\n'@",
    "git commit -m 'fix(x): it''s ok'",
    'git commit -m "fix(x): don\'t use C:\\foo"',
    'git commit -m "fix(x): costs 5`$" | Select-Object -Last 3',
    'git commit -m "fix(x): $name"',
    'git commit `\n  -m "fix(x): y"',
  ]) assertSilent(commit(command, { cwd: app, tool: 'PowerShell' }));
});

test('a committed secret file with a new time but the same content does not block other commits', () => {
  const { app } = staged({ '.env': 'PORT=3000\n', 'a.js': 'const a = 1;\n' });
  commitAll(app);
  write(app, { 'a.js': 'const a = 2;\n' });
  gitIn(app, 'add', 'a.js');
  utimesSync(join(app, '.env'), new Date(0), new Date(0));
  assertSilent(commit('git commit -m x', { cwd: app }));
  write(app, { '.env': 'PORT=3001\n' });
  assert.match(assertDeny(commit('git commit -am x', { cwd: app })), /\.env is a secret file/);
});

test('allows the -F form of the hint and other everyday endings unquoted', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  for (const command of [
    'git commit -F $TMPDIR/msg.txt',
    'git commit -F - < msg.txt',
    'git commit -F - <<EOF\nfix(x): y\nEOF',
    "git commit -m \"$(cat << 'EOF'\nfix: `x`\nEOF\n)\"",
    'git commit -m x 2>&1 | tail -3 || true',
    'git commit -m x &>/dev/null',
  ]) assertSilent(commit(command, { cwd: app }));
  for (const command of [
    'git commit -F C:\\tmp\\msg.txt',
    'git commit -F .\\msg.txt',
    'git commit -F $env:TEMP\\msg.txt',
    'git commit -m "x" -- .\\src\\a.ts',
    'git commit -m x *> $null',
  ]) assertSilent(commit(command, { cwd: app, tool: 'PowerShell' }));
});

test('denies commands beside the commit in less obvious places', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  for (const command of [
    'git commit -am x\r$(sh mk.sh)',
    'git commit -am x | cat - \\\n| sh mk.sh',
    'git commit -am x && true &2>/dev/null sh mk.sh',
    'git commit -am x | cat.sh',
  ]) assert.match(assertDeny(commit(command, { cwd: app })), /may create files/, command);
  for (const command of ['git commit -am x | Select-Object -Last 3,\n(./mk.ps1)', 'git commit -F $x(./mk.ps1)']) {
    assert.match(assertDeny(commit(command, { cwd: app, tool: 'PowerShell' })), /may create files/, command);
  }
});

test('a committed binary secret file counts only when its content changed', () => {
  const { app } = staged({ 'd.p12': 'a\0b\n', 'a.js': 'const a = 1;\n' });
  commitAll(app);
  write(app, { 'a.js': 'const a = 2;\n' });
  gitIn(app, 'add', 'a.js');
  utimesSync(join(app, 'd.p12'), new Date(0), new Date(0));
  assertSilent(commit('git commit -m x', { cwd: app }));
  write(app, { 'd.p12': 'a\0c\n' });
  assert.match(assertDeny(commit('git commit -am x', { cwd: app })), /d\.p12 is a secret file/);
});

test('denies commands beside the commit that quotes, escapes or the shell syntax hide', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  const passed = (tool, commands) => commands.filter((command) =>
    !/may create files/.test(commit(command, { cwd: app, tool }).json?.hookSpecificOutput?.permissionDecisionReason ?? ''));
  const bash = passed('Bash', [
    'git commit -am x | tail "; $(sh mk.sh)"',
    'git commit -am x | cat "a\n$(sh mk.sh)"',
    'git commit -am x && echo \\>& sh mk.sh',
    'git commit -am x && echo a\\&& sh mk.sh',
    'git commit -am x && echo >\\a& sh mk.sh',
    "git commit -am \"$(cat <<'EOF'\nx\nEOF)\n$(sh mk.sh)\nEOF\n)\"",
    'git commit -am "$(cat <<EOF\nx\nEOF) ; sh mk.sh\nEOF\n)"',
    "git commit -am \"$(cat <<'EOF'\nx\nEOF a)\n$(sh mk.sh)\nEOF\n)\"",
  ]);
  const powershell = passed('PowerShell', [
    'git commit -am x &>$null ./mk.ps1',
    'git commit -am x && echo a &>$null ./mk.ps1',
    'git commit -am x | Select-Object "; $(./mk.ps1)"',
    'git commit -am x | Select-Object \u201c; $(./mk.ps1)\u201d',
    'git commit -am x\n| ForEach-Object -Begin { ./mk.ps1 }',
    'git commit -am x # note\r\n\r\n  | ForEach-Object -Begin { ./mk.ps1 }',
    'git commit -am x # a && b\n| ForEach-Object -Begin { ./mk.ps1 }',
    'git commit -am x\n<# note #> # more\n| ForEach-Object -Begin { ./mk.ps1 }',
    'git commit -am x && echo a <# c #>& ./mk.ps1',
    "git commit -a --% -m 'a | ./mk.ps1 #'",
    'git commit -a --% -m x',
  ]);
  assert.deepEqual({ bash, powershell }, { bash: [], powershell: [] });
});

test('allows everyday commands after the commit', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  for (const command of [
    'git commit -m x && echo done 2>&1',
    'git commit -m x | tail -3 && echo a\\ b',
    "git commit -m \"$(cat <<'EOF'\nfix: x\n\nAn EOF marker (like this) stays text\nEOF\n)\"",
  ]) assertSilent(commit(command, { cwd: app }));
  for (const command of [
    'git commit -m x 2>&1 | Select-Object -Last 3',
    'git commit -m x\n./next.ps1',
    'git commit -m x\n& ./next.ps1',
    "git commit -m x\nWrite-Output @'\n| Check | Result |\n'@",
    'git commit -m x\nGet-ChildItem\n  | Select-Object -First 3',
    'git commit -m x; Get-ChildItem\n  | Select-Object -First 3',
    'git commit -m x\n  | Select-Object -Last 3',
    "git commit -m x # don't wait\n./next.ps1",
    'git commit -m x && echo done 2>&1',
  ]) assertSilent(commit(command, { cwd: app, tool: 'PowerShell' }));
});

test('the hint for -F names the words a path must not contain', () => {
  const { app } = staged({ 'a.js': 'const a = 1;\n' });
  assert.match(assertDeny(commit('git commit -F .\\commit-msg.txt', { cwd: app, tool: 'PowerShell' })), /path without these words/);
  assertSilent(commit("git commit -F '.\\msg (1).txt'", { cwd: app, tool: 'PowerShell' }));
  assertSilent(commit("git commit -F 'my msg.txt'", { cwd: app }));
});
