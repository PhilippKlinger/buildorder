// github-checklist: the GitHub settings as a checklist with ready commands in the workspace (AK-6, K5).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, cli, codeRepo, gitIn, tmp } from '../helpers/cli.mjs';
import { multiRepoWorkspace } from '../helpers/workspace.mjs';

after(cleanup);

// An scp-style remote, assembled so no address-like literal is tracked.
const SSH_REMOTE = ['git', 'github.com:acme/shop.git'].join('@');
// Built from char codes: this file stays ASCII (shipped text is English).
const UMLAUT = new RegExp(`[${String.fromCharCode(0xe4, 0xf6, 0xfc, 0xdf)}]`);
const read = (dir, rel) => readFileSync(join(dir, ...rel.split('/')), 'utf8');

// A ci.yml with the ci-ok job, as the standard writes it.
const CI_OK = { '.github/workflows/ci.yml': 'name: ci\non: push\njobs:\n  ci-ok:\n    runs-on: ubuntu-latest\n' };

/** A workspace with one repo `shop app`; `ciOk`: the repo has the ci-ok job; `visibility` goes to scaffold. */
function workspace(label, remote, { ciOk = true, visibility, lang } = {}) {
  const root = tmp(label);
  const repo = codeRepo(null, { 'src/main.ts': 'console.log(1);\n', ...(ciOk ? CI_OK : {}) }, { dir: join(root, 'shop app') });
  if (remote) gitIn(repo, 'remote', 'add', 'origin', remote);
  assert.equal(cli('scaffold', root, ...(lang ? ['--lang', lang] : []), ...(visibility ? ['--visibility', visibility] : [])).status, 0);
  return root;
}

function checklist(dir) {
  const r = cli('github-checklist', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  return r.json;
}

test('writes the checklist and the ruleset into the workspace, with the repo slug from the remote', () => {
  const root = workspace('github remote', SSH_REMOTE);
  const out = checklist(root);
  assert.equal(out.ok, true);
  assert.equal(out.dir, root);
  assert.deepEqual(out.files, [
    { path: 'docs/github-settings.md', state: 'created' },
    { path: 'docs/github-ruleset.json', state: 'created' },
  ]);
  assert.deepEqual(out.repos, [{ path: 'shop app', slug: 'acme/shop', remote: true, ciOk: true, visibility: null }]);

  const md = read(root, 'docs/github-settings.md');
  assert.match(md, /^## shop app \(`acme\/shop`\)$/m);
  assert.ok(md.includes('gh api --method POST repos/acme/shop/rulesets --input docs/github-ruleset.json'));
  assert.ok(md.includes('gh api --method PATCH repos/acme/shop -f "security_and_analysis[secret_scanning][status]=enabled"'
    + ' -f "security_and_analysis[secret_scanning_push_protection][status]=enabled"'));
  assert.ok(md.includes('gh api --method PUT repos/acme/shop/vulnerability-alerts'));
  assert.match(md, /never creates a repo, pushes or calls the GitHub API/);
  assert.doesNotMatch(md, /OWNER/);

  const ruleset = JSON.parse(read(root, 'docs/github-ruleset.json'));
  assert.equal(ruleset.target, 'branch');
  assert.equal(ruleset.enforcement, 'active');
  assert.deepEqual(ruleset.conditions.ref_name.include, ['~DEFAULT_BRANCH']);
  const rules = Object.fromEntries(ruleset.rules.map((r) => [r.type, r.parameters ?? {}]));
  assert.deepEqual(Object.keys(rules).sort(), ['deletion', 'non_fast_forward', 'pull_request', 'required_status_checks']);
  assert.deepEqual(rules.required_status_checks.required_status_checks, [{ context: 'ci-ok' }]);
  assert.equal(rules.pull_request.required_approving_review_count, 0, 'a solo developer can merge after ci-ok');
});

test('an https remote gives the slug without its credentials; without a remote the slug is a placeholder', () => {
  const token = ['tok', 'en'].join('');
  const https = workspace('github https', `https://someone:${token}@github.com/acme/shop.git`);
  assert.equal(checklist(https).repos[0].slug, 'acme/shop');
  assert.doesNotMatch(read(https, 'docs/github-settings.md'), new RegExp(`someone|${token}`));

  const local = workspace('github no remote');
  assert.deepEqual(checklist(local).repos,
    [{ path: 'shop app', slug: 'OWNER/shop-app', remote: false, ciOk: true, visibility: null }]);
  const md = read(local, 'docs/github-settings.md');
  assert.ok(md.includes('repos/OWNER/shop-app/rulesets'));
  assert.match(md, /No GitHub remote yet: after the first push, replace `OWNER\/shop-app`/);
});

test('--repo owner/name names the repo when it has no local remote; a local remote wins; a bad value is refused', () => {
  const local = workspace('github given');
  const r = cli('github-checklist', local, '--repo', 'acme/shop-api');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.repos, [{ path: 'shop app', slug: 'acme/shop-api', remote: true, ciOk: true, visibility: null }]);
  const md = read(local, 'docs/github-settings.md');
  assert.ok(md.includes('repos/acme/shop-api/rulesets'));
  assert.doesNotMatch(md, /OWNER|No GitHub remote yet/);

  const bad = cli('github-checklist', workspace('github bad repo'), '--repo', 'not a slug');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--repo/);
});

test('--repo is refused unless exactly one repo lacks an origin; hostile owner/name shapes are refused', () => {
  const withRemote = workspace('github given remote', SSH_REMOTE);
  const refused = cli('github-checklist', withRemote, '--repo', 'acme/other');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--repo.*exactly one repo without a GitHub origin/);

  const local = workspace('github shapes');
  for (const bad of ['-acme/shop', 'acme-/..', 'acme/..', 'acme/.', 'acme/-x', 'a_b/shop', `${'a'.repeat(40)}/shop`, 'acme/shop/extra']) {
    const r = cli('github-checklist', local, '--repo', bad);
    assert.equal(r.status, 1, bad);
    assert.match(r.stderr, /--repo/, bad);
  }
  assert.equal(cli('github-checklist', local, '--repo', 'Acme-1/my.repo_x-y').status, 0);
});

const LOOSE = 'docs/github-ruleset-without-checks.json';

test('a repo without the ci-ok job gets a ruleset without required checks and a step to add ci-ok later', () => {
  const root = workspace('github no ci-ok', SSH_REMOTE, { ciOk: false });
  const out = checklist(root);
  assert.equal(out.repos[0].ciOk, false);
  assert.deepEqual(out.files.map((f) => f.path), ['docs/github-settings.md', 'docs/github-ruleset.json', LOOSE]);
  const md = read(root, 'docs/github-settings.md');
  assert.ok(md.includes(`gh api --method POST repos/acme/shop/rulesets --input ${LOOSE}`));
  assert.ok(!md.includes('--method POST repos/acme/shop/rulesets --input docs/github-ruleset.json'), 'not up front');
  assert.match(md, /Once `ci\.yml` with the `ci-ok` job is on `main`/);
  assert.ok(md.includes('gh api --method PUT repos/acme/shop/rulesets/RULESET_ID --input docs/github-ruleset.json'));
  const loose = JSON.parse(read(root, LOOSE));
  assert.deepEqual(loose.rules.map((r) => r.type), ['deletion', 'non_fast_forward', 'pull_request']);
});

test('a private repo gets no secret scanning commands, and the reason instead', () => {
  const root = workspace('github private', SSH_REMOTE, { visibility: 'private' });
  assert.equal(checklist(root).repos[0].visibility, 'private');
  const md = read(root, 'docs/github-settings.md');
  assert.doesNotMatch(md, /secret_scanning/);
  assert.match(md, /Secret scanning and push protection: left out, a private repo needs GitHub Advanced Security/);
  assert.ok(md.includes('gh api --method PUT repos/acme/shop/vulnerability-alerts'), 'Dependabot alerts stay');
  assert.ok(md.includes('--method POST repos/acme/shop/rulesets --input docs/github-ruleset.json'));
});

const commandsOf = (md) => md.split('\n').filter((l) => l.trim().startsWith('gh api'));
function checklistText(label, remote, opts) {
  const root = workspace(label, remote, opts);
  checklist(root);
  return read(root, 'docs/github-settings.md');
}

test('the checklist follows language.docs: German text with umlauts, the same commands as English', () => {
  for (const [label, opts] of [['plain', {}], ['no ci-ok', { ciOk: false }], ['private', { visibility: 'private' }]]) {
    const en = checklistText('github en ' + label, SSH_REMOTE, { ...opts, lang: 'en' });
    const de = checklistText('github de ' + label, SSH_REMOTE, { ...opts, lang: 'de' });
    assert.match(de, /^# GitHub-Einstellungen$/m, label);
    assert.match(de, /^## shop app \(`acme\/shop`\)$/m, label);
    assert.match(de, /Befehle/, label);
    assert.doesNotMatch(de, /Written by|Run these commands|Dependabot alerts|Ruleset on/, label);
    assert.deepEqual(commandsOf(de), commandsOf(en), label + ': commands are not translated');
  }
  const loosePrivate = checklistText('github de words', null, { lang: 'de', visibility: 'private', ciOk: false });
  assert.match(loosePrivate, UMLAUT, 'real umlauts');
  assert.doesNotMatch(loosePrivate, /fuer|ueber|koennen|waehrend|muessen/i, 'no ae/oe/ue transliteration');
  assert.match(loosePrivate, /Noch kein GitHub-Remote/);
});

test('a second run keeps both files as they are', () => {
  const root = workspace('github rerun', SSH_REMOTE);
  checklist(root);
  const before = read(root, 'docs/github-settings.md');
  const again = checklist(root);
  assert.deepEqual(again.files.map((f) => f.state), ['exists', 'exists']);
  assert.equal(read(root, 'docs/github-settings.md'), before);
});

test('outside a workspace it fails with one line and writes nothing', () => {
  const dir = tmp('github outside');
  const r = cli('github-checklist', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^buildorder: not inside a Buildorder workspace: .+\n$/);
});

// --- --done (C5) ---
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const multi = () => multiRepoWorkspace({
  registered: true, withOrigin: ['shop/web'], visibility: { 'shop/api': 'private', 'shop/web': 'public' },
});
const sectionOf = (md, path) => md.split(/^## /m).find((s) => s.startsWith(`${path} `));

test('github-checklist without --done is unchanged', () => {
  const { root } = multi();
  assert.equal(cli('github-checklist', root).status, 0);
  const hash = createHash('sha256').update(readFileSync(join(root, 'docs', 'github-settings.md'))).digest('hex');
  assert.equal(hash, '1e6e83f69bedad4c40bfac98801eb28534568af07d06825d461c461b4efe50d1');
});

test('github-checklist --done ticks exactly the named step', () => {
  const { root } = multi();
  const r = cli('github-checklist', root, '--done', 'shop/api=create');
  assert.equal(r.status, 0, r.stderr);
  const md = read(root, 'docs/github-settings.md');
  const api = sectionOf(md, 'shop/api');
  assert.ok(api.includes(`- [x] Repo created on GitHub (${todayIso()})`));
  assert.match(api, /- \[ \] Push `main` to the new repo/, 'push stays open');
  assert.match(api, /git -C shop\/api push -u origin main/);
  assert.match(api, /- \[ \] Dependabot alerts/, 'settings stay open');
  const web = sectionOf(md, 'shop/web');
  assert.doesNotMatch(web, /\[x\]/, 'another repo is untouched');
  assert.doesNotMatch(web, /Repo created/);

  const both = cli('github-checklist', multi().root, '--done', 'shop/api=push', '--done', 'shop/web=settings');
  assert.equal(both.status, 0, both.stderr);
});

test('github-checklist --done settings ticks the settings, and an unknown path or step fails before any write', () => {
  const { root } = multi();
  assert.equal(cli('github-checklist', root, '--done', 'shop/web=settings').status, 0);
  const web = sectionOf(read(root, 'docs/github-settings.md'), 'shop/web');
  assert.ok(web.includes(`- [x] GitHub settings applied (${todayIso()})`));
  assert.doesNotMatch(web, /secret_scanning/);

  for (const bad of ['nope=create', 'shop/api=deploy', 'shop/api', '=create']) {
    const w = multi().root;
    const r = cli('github-checklist', w, '--done', bad);
    assert.equal(r.status, 1, bad);
    assert.match(r.stderr, /--done/, bad);
    assert.equal(existsSync(join(w, 'docs')), false, `no write for ${bad}`);
  }
});

test('github-checklist --done ticks steps in an unchanged existing checklist', () => {
  const { root } = multi();
  assert.equal(cli('github-checklist', root).status, 0);
  const again = cli('github-checklist', root);
  assert.equal(again.json.files[0].state, 'exists', 'without --done an existing file stays');
  const r = cli('github-checklist', root, '--done', 'shop/api=create');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.files[0], { path: 'docs/github-settings.md', state: 'updated' });
  assert.ok(sectionOf(read(root, 'docs/github-settings.md'), 'shop/api').includes(`- [x] Repo created on GitHub (${todayIso()})`));
});

test('github-checklist --done leaves a checklist the person edited untouched', () => {
  const { root } = multi();
  assert.equal(cli('github-checklist', root).status, 0);
  const path = join(root, 'docs', 'github-settings.md');
  const edited = `${readFileSync(path, 'utf8')}\nMy own note.\n`;
  writeFileSync(path, edited);
  const r = cli('github-checklist', root, '--done', 'shop/api=create');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.files[0], { path: 'docs/github-settings.md', state: 'changed' });
  assert.equal(readFileSync(path, 'utf8'), edited);
});

// --- review 1.3 fixes ---
const wsJson = (root) => JSON.parse(read(root, '.claude/workspace.json'));
const lfHash = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
const githubUrl = (slug) => `https://github.com/${slug}.git`;

test('github-checklist records the hash of the checklist it wrote in workspace.json (I1)', () => {
  const { root } = multi();
  assert.equal(cli('github-checklist', root).status, 0);
  const record = wsJson(root).templateHashes['docs/github-settings.md'];
  assert.deepEqual(record, { file: lfHash(read(root, 'docs/github-settings.md')) });
});

test('--done ticks the checklist written before init created the repo (I1, real sequence)', () => {
  const { root } = multi();
  assert.equal(cli('github-checklist', root).status, 0);
  assert.match(sectionOf(read(root, 'docs/github-settings.md'), 'shop/api'), /OWNER\/api/);
  // gh repo create ... --remote origin adds the origin.
  gitIn(join(root, 'shop', 'api'), 'remote', 'add', 'origin', githubUrl('o/api'));
  const r = cli('github-checklist', root, '--done', 'shop/api=create', '--done', 'shop/api=push');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.files[0], { path: 'docs/github-settings.md', state: 'updated' });
  const md = read(root, 'docs/github-settings.md');
  const api = sectionOf(md, 'shop/api');
  assert.match(api, /^shop\/api \(`o\/api`\)$/m);
  assert.ok(api.includes(`- [x] Repo created on GitHub (${todayIso()})`));
  assert.ok(api.includes(`- [x] \`main\` pushed (${todayIso()})`));
  assert.doesNotMatch(api, /OWNER/);
  assert.equal(wsJson(root).templateHashes['docs/github-settings.md'].file, lfHash(md), 'the rewrite is recorded');
  const again = cli('github-checklist', root, '--done', 'shop/api=create', '--done', 'shop/api=push', '--done', 'shop/api=settings');
  assert.equal(again.json.files[0].state, 'updated', 'a second record call ticks again');
});

test('--done leaves a checklist without a record untouched (I1)', () => {
  const { root } = multi();
  assert.equal(cli('github-checklist', root).status, 0);
  const ws = wsJson(root);
  delete ws.templateHashes['docs/github-settings.md'];
  writeFileSync(join(root, '.claude', 'workspace.json'), JSON.stringify(ws, null, 2) + '\n');
  const before = read(root, 'docs/github-settings.md');
  const r = cli('github-checklist', root, '--done', 'shop/api=create');
  assert.deepEqual(r.json.files[0], { path: 'docs/github-settings.md', state: 'changed' });
  assert.equal(read(root, 'docs/github-settings.md'), before);
});

test('--done .=create ticks the docs repo in the command shape of the init skill (I2)', () => {
  const { root } = multi();
  gitIn(root, 'init', '-q', '-b', 'main');
  assert.equal(cli('github-checklist', root).status, 0);
  assert.doesNotMatch(read(root, 'docs/github-settings.md'), /^## \. /m, 'no docs section without --done');
  gitIn(root, 'remote', 'add', 'origin', githubUrl('o/shop-docs'));
  gitIn(join(root, 'shop', 'api'), 'remote', 'add', 'origin', githubUrl('o/api'));
  const r = cli('github-checklist', root, '--done', '.=create', '--done', 'shop/api=create');
  assert.equal(r.status, 0, r.stderr);
  const md = read(root, 'docs/github-settings.md');
  const docs = md.split(/^## /m).find((s) => s.startsWith('. '));
  assert.ok(docs, 'a docs section');
  assert.match(docs, /^\. \(`o\/shop-docs`\)$/m);
  assert.ok(docs.includes(`- [x] Docs repo created on GitHub, private (${todayIso()})`));
  assert.ok(sectionOf(md, 'shop/api').includes(`- [x] Repo created on GitHub (${todayIso()})`));

  for (const bad of ['.=push', '.=settings']) {
    const w = multi().root;
    const refused = cli('github-checklist', w, '--done', bad);
    assert.equal(refused.status, 1, bad);
    assert.match(refused.stderr, /--done: the docs repo has only the step create/, bad);
    assert.equal(existsSync(join(w, 'docs')), false, `no write for ${bad}`);
  }
});

test('--done ticks each settings command on its own (M6)', () => {
  const { root } = multi();
  const r = cli('github-checklist', root, '--done', 'shop/web=settings:alerts', '--done', 'shop/api=settings:ruleset');
  assert.equal(r.status, 0, r.stderr);
  const md = read(root, 'docs/github-settings.md');
  const web = sectionOf(md, 'shop/web');
  assert.ok(web.includes(`- [x] Dependabot alerts enabled (${todayIso()})`));
  assert.doesNotMatch(web, /vulnerability-alerts/);
  assert.match(web, /secret_scanning/, 'secret scanning stays open');
  assert.match(web, /repos\/o\/web\/rulesets/, 'the ruleset stays open');
  const api = sectionOf(md, 'shop/api');
  assert.ok(api.includes(`- [x] Ruleset on the default branch created (${todayIso()})`));
  assert.doesNotMatch(api, /--method POST repos\/OWNER\/api\/rulesets/);
  assert.match(api, /vulnerability-alerts/, 'alerts stay open');

  const bad = multi().root;
  const refused = cli('github-checklist', bad, '--done', 'shop/web=settings:nope');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--done: unknown step 'settings:nope'/);
});

test('--done finds upper-case repo folders in the recorded spelling and, on Windows, in any case (C1)', () => {
  const { root } = multiRepoWorkspace({ registered: true, names: ['Shop/Api', 'Shop/Web'] });
  const r = cli('github-checklist', root, '--done', 'Shop/Api=create');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.repos.map((x) => x.path).sort(), ['Shop/Api', 'Shop/Web', 'notes']);
  assert.ok(sectionOf(read(root, 'docs/github-settings.md'), 'Shop/Api').includes('- [x] Repo created on GitHub'));
  if (process.platform === 'win32') {
    const lower = multiRepoWorkspace({ registered: true, names: ['Shop/Api', 'Shop/Web'] });
    assert.equal(cli('github-checklist', lower.root, '--done', 'shop/api=create').status, 0);
  }
});

// --- 1.3.1 (practice test S3-5, S1-6, S5-2): owner, names and non-GitHub origins ---

const GITLAB_REMOTE = ['git', 'gitlab.com:o/web.git'].join('@');

test('github-checklist uses --owner and --name for repos without origin', () => {
  const { root } = multi();
  const r = cli('github-checklist', root, '--owner', 'acme', '--name', 'shop/api=api-service');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.repos.map((x) => [x.path, x.slug, x.remote]), [
    ['shop/api', 'acme/api-service', false], ['shop/web', 'o/web', true], ['notes', 'acme/notes', false],
  ]);
  const md = read(root, 'docs/github-settings.md');
  assert.ok(md.includes('repos/acme/api-service/rulesets'));
  assert.ok(md.includes('repos/acme/notes/vulnerability-alerts'));
  assert.ok(md.includes('repos/o/web/rulesets'), 'an origin still wins');
  assert.doesNotMatch(md, /OWNER/);
  assert.doesNotMatch(md, /No GitHub remote yet/, 'the slug is real, nothing to replace');
  // The create step of a --done checklist uses the named repo, and the hash record still follows the file.
  const done = cli('github-checklist', root, '--owner', 'acme', '--name', 'shop/api=api-service', '--done', 'shop/web=push');
  assert.equal(done.status, 0, done.stderr);
  assert.match(read(root, 'docs/github-settings.md'), /gh repo create acme\/api-service --private --source shop\/api --remote origin/);
  assert.deepEqual(wsJson(root).templateHashes['docs/github-settings.md'], { file: lfHash(read(root, 'docs/github-settings.md')) });
  // The docs repo takes its default or its own name.
  const docs = multi();
  assert.equal(cli('github-checklist', docs.root, '--owner', 'acme', '--name', '.=my-docs', '--done', '.=create').status, 0);
  assert.match(read(docs.root, 'docs/github-settings.md'), /^## \. \(`acme\/my-docs`\)$/m);
  // The same validation as github-plan, before anything is written.
  const bad = multi();
  for (const [args, re] of [
    [['--owner', 'a_b'], /--owner must be a GitHub login/],
    [['--owner', 'acme', '--name', 'nope=x'], /--name: unknown repo path 'nope'/],
    [['--owner', 'acme', '--name', 'shop/api=-x'], /--name: '-x' is not a valid repo name/],
    [['--owner', 'acme', '--name', 'shop/api'], /--name must look like <path>=<name>/],
    [['--name', 'shop/api=x'], /--name needs --owner/],
  ]) {
    const e = cli('github-checklist', bad.root, ...args);
    assert.equal(e.status, 1, args.join(' '));
    assert.match(e.stderr, re);
    assert.equal(existsSync(join(bad.root, 'docs', 'github-settings.md')), false);
  }
});

test('github-checklist explains a non-GitHub origin instead of listing commands', () => {
  const { root } = multiRepoWorkspace({ registered: true, visibility: { 'shop/api': 'private', 'shop/web': 'public' } });
  gitIn(join(root, 'shop', 'web'), 'remote', 'add', 'origin', GITLAB_REMOTE);
  const out = cli('github-checklist', root, '--done', 'shop/api=create');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.json.repos.find((x) => x.path === 'shop/web').slug, null);
  const web = read(root, 'docs/github-settings.md').split(/^## /m).find((s) => s.startsWith('shop/web'));
  assert.match(web, /Its origin is not on GitHub; Buildorder sets nothing up there\./);
  assert.doesNotMatch(web, /gh |OWNER|```/);
  // German text with umlauts, from the German template.
  const de = multiRepoWorkspace({ registered: true });
  gitIn(join(de.root, 'shop', 'web'), 'remote', 'add', 'origin', GITLAB_REMOTE);
  const file = join(de.root, '.claude', 'workspace.json');
  writeFileSync(file, JSON.stringify({ ...wsJson(de.root), language: { docs: 'de' } }));
  assert.equal(cli('github-checklist', de.root).status, 0);
  const deWeb = read(de.root, 'docs/github-settings.md').split(/^## /m).find((s) => s.startsWith('shop/web'));
  assert.match(deWeb, /liegt nicht auf GitHub/);
  assert.match(deWeb, UMLAUT);
  assert.doesNotMatch(deWeb, /gh /);
});

test('github-checklist without --owner is unchanged', () => {
  const { root } = multi();
  const out = checklist(root);
  assert.deepEqual(out.repos.map((x) => [x.path, x.slug, x.remote]), [
    ['shop/api', 'OWNER/api', false], ['shop/web', 'o/web', true], ['notes', 'OWNER/notes', false],
  ]);
  const md = read(root, 'docs/github-settings.md');
  assert.match(md, /No GitHub remote yet: after the first push, replace `OWNER\/api`/);
  assert.equal(createHash('sha256').update(readFileSync(join(root, 'docs', 'github-settings.md'))).digest('hex'),
    '1e6e83f69bedad4c40bfac98801eb28534568af07d06825d461c461b4efe50d1');
});

// --- 1.3.1 fix wave: names settled before the checklist, --done keeps them, non-GitHub origins ---

test('github-checklist with settled names targets the right repo for a/app and b/app', () => {
  const { root } = multiRepoWorkspace({ registered: true, sameName: true, visibility: { 'a/app': 'private', 'b/app': 'private' } });
  const r = cli('github-checklist', root, '--owner', 'acme', '--name', 'a/app=app-a', '--name', 'b/app=app-b');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.repos.map((x) => [x.path, x.slug]), [['a/app', 'acme/app-a'], ['b/app', 'acme/app-b']]);
  const md = read(root, 'docs/github-settings.md');
  assert.ok(sectionOf(md, 'a/app').includes('repos/acme/app-a/rulesets'));
  assert.ok(sectionOf(md, 'b/app').includes('repos/acme/app-b/rulesets'));
  // The final --done call with the same flags keeps both names, also for a repo that was declined.
  const done = cli('github-checklist', root, '--owner', 'acme', '--name', 'a/app=app-a', '--name', 'b/app=app-b', '--done', '.=create', '--done', 'a/app=create');
  assert.equal(done.status, 0, done.stderr);
  const after = read(root, 'docs/github-settings.md');
  assert.ok(sectionOf(after, 'b/app').includes('repos/acme/app-b/rulesets'));
  assert.doesNotMatch(after, /OWNER|acme\/app`/);
});

test('github-checklist refuses --name and --done for a repo with a non-GitHub origin before any write', () => {
  for (const extra of [['--name', 'shop/web=other'], ['--done', 'shop/web=create']]) {
    const { root } = multiRepoWorkspace({ registered: true, visibility: { 'shop/api': 'private', 'shop/web': 'public' } });
    gitIn(join(root, 'shop', 'web'), 'remote', 'add', 'origin', GITLAB_REMOTE);
    const r = cli('github-checklist', root, '--owner', 'acme', ...extra);
    assert.equal(r.status, 1, extra.join(' '));
    assert.match(r.stderr, /shop\/web.*not on GitHub/);
    assert.equal(existsSync(join(root, 'docs', 'github-settings.md')), false);
  }
});

test('github-checklist writes no loose ruleset for a non-GitHub repo without ci-ok', () => {
  const { root } = multiRepoWorkspace({ registered: true, sameName: true, visibility: { 'a/app': 'private', 'b/app': 'public' } });
  mkdirSync(join(root, 'a', 'app', '.github', 'workflows'), { recursive: true });
  writeFileSync(join(root, 'a', 'app', '.github', 'workflows', 'ci.yml'), CI_OK['.github/workflows/ci.yml']);
  gitIn(join(root, 'b', 'app'), 'remote', 'add', 'origin', GITLAB_REMOTE);
  // a/app has ci-ok; b/app has none but lives elsewhere, so no command would use the loose ruleset.
  assert.equal(cli('github-checklist', root).status, 0);
  assert.equal(existsSync(join(root, 'docs', 'github-ruleset-without-checks.json')), false);
});

test('github-checklist with --owner still shows create for a repo without origin', () => {
  const { root } = multi();
  assert.equal(cli('github-checklist', root, '--owner', 'acme', '--name', 'shop/api=api-service').status, 0);
  const md = read(root, 'docs/github-settings.md');
  assert.match(md, /Create the repo on GitHub \(it has no GitHub remote yet\)/);
  assert.match(md, /gh repo create acme\/api-service --private/);
});

/** The checklist of a workspace with the repo folders `path` (named `one`) and `plain`. */
function checklistFor(path, lang = 'en') {
  const { root } = multiRepoWorkspace({ registered: true, names: [path, 'plain'], visibility: { [path]: 'private', plain: 'private' } });
  const file = join(root, '.claude', 'workspace.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), language: { docs: lang } }));
  assert.equal(cli('github-checklist', root, '--owner', 'acme', '--name', `${path}=one`, '--done', 'plain=create').status, 0);
  return read(root, 'docs/github-settings.md');
}

test('github-checklist quotes a folder name so that no shell expands or splits it', () => {
  // Double quotes work in bash, PowerShell and cmd; only `$`, a backtick and the like need single quotes.
  for (const [path, quoted] of [
    ['plain-2', 'plain-2'], ['my app', '"my app"'], ['a & b', '"a & b"'], ["it's", '"it\'s"'], ['@acme', '"@acme"'], ['x%y', '"x%y"'],
    ['a$(echo pwned) `b`', "'a$(echo pwned) `b`'"], ['wow!', "'wow!'"],
  ]) {
    const md = checklistFor(path);
    assert.ok(md.includes(`gh repo create acme/one --private --source ${quoted} --remote origin`), md);
    assert.ok(md.includes(`git -C ${quoted} push -u origin main`), md);
  }
});

test('github-checklist shows a sentence instead of a command for a folder name no quoting keeps safe', () => {
  // PowerShell also ends a single-quoted string at the typographic quotes U+2018 to U+201B; cmd knows no single quotes.
  for (const path of ["it's $(echo pwned)", `it${String.fromCharCode(0x2019)}s $(echo pwned)`, '$(echo pwned) & b']) {
    for (const lang of ['en', 'de']) {
      const md = checklistFor(path, lang);
      assert.doesNotMatch(md, /gh repo create acme\/one|git -C .*echo pwned/);
      assert.equal(md.split(lang === 'de' ? 'Kein fertiger Befehl' : 'No ready command').length, 3, 'one sentence for create, one for push');
      assert.ok(md.includes('gh api --method PUT repos/acme/one/vulnerability-alerts'), 'the settings commands do not need the path');
    }
  }
});
