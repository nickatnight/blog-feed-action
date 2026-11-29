import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

// Runs the committed bundle the way a workflow does: INPUT_* env vars, cwd in a checkout, a GITHUB_OUTPUT file.
// CI runs `pnpm build` first, so this tests the code that ships.
const DIST = path.join(import.meta.dirname, '..', 'dist', 'index.cjs');
const FEED = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'feed.xml'), 'utf8');
const EMPTY_FEED = '<?xml version="1.0"?><rss version="2.0"><channel><title>Empty</title></channel></rss>';
const README = '# Me\n<!-- BLOG-POST-LIST:START -->\n<!-- BLOG-POST-LIST:END -->\n';
const UPDATED =
	'# Me\n<!-- BLOG-POST-LIST:START -->\n- [Newer post](https://blog.example.com/newer)\n- [Older post](https://blog.example.com/older)\n<!-- BLOG-POST-LIST:END -->\n';
const COMMIT = 'Updated with the latest blog posts';
const KEEPALIVE = 'Keepalive: no new posts, keeping scheduled workflows enabled';
const OLD = '2020-01-01T00:00:00Z'; // well past the 50-day keepalive threshold

// The runner fills these from action.yml; config.ts has no fallback for them
const DEFAULTS = {
	enable_keepalive: 'true',
	filter_comments: 'stackoverflow/Comment by $author/,stackexchange/Comment by $author/',
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-feed-action-test-'));
const emptyConfig = path.join(root, 'gitconfig');
fs.writeFileSync(emptyConfig, '');
// Keep the developer's git config (signing, hooks) and any CI GITHUB_*/INPUT_* vars out of every run
const cleanEnv = {
	...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(INPUT_|GITHUB_|RUNNER_|GIT_)/.test(k))),
	// Empty, not absent (node re-adds an absent one): coverage of the 1 MB bundle would swamp the src/ report
	NODE_V8_COVERAGE: '',
	GIT_CONFIG_GLOBAL: emptyConfig,
	GIT_CONFIG_NOSYSTEM: '1',
};
const identity = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com' };

const routes = new Map([
	['/rss', [200, FEED]],
	['/empty', [200, EMPTY_FEED]],
	['/down', [503, '']],
] as const);
const server = http.createServer((req, res) => {
	const [status, body] = routes.get(req.url as never) ?? [404, ''];
	res.writeHead(status).end(body);
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

after(() => {
	server.close();
	fs.rmSync(root, { recursive: true, force: true });
});

const git = (cwd: string, args: string[], env: Record<string, string> = {}) =>
	execFileSync('git', args, { cwd, env: { ...cleanEnv, ...identity, ...env }, encoding: 'utf8' });

type Repo = { dir: string; remote: string; work: string };
let repos = 0;

/** A bare origin and a clone of it on main, holding one commit with the README. */
function repo({ readme = README, date }: { readme?: string; date?: string } = {}): Repo {
	const dir = path.join(root, String(repos++));
	const remote = path.join(dir, 'remote.git');
	const work = path.join(dir, 'work');
	fs.mkdirSync(work, { recursive: true });
	git(dir, ['init', '-q', '--bare', '-b', 'main', remote]);
	git(work, ['init', '-q', '-b', 'main']);
	fs.writeFileSync(path.join(work, 'README.md'), readme);
	git(work, ['add', '.']);
	git(work, ['commit', '-q', '-m', 'init'], date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {});
	git(work, ['remote', 'add', 'origin', remote]);
	git(work, ['push', '-q', 'origin', 'main']);
	return { dir, remote, work };
}

const remoteReadme = (r: Repo) => git(r.remote, ['show', 'main:README.md']);
const remoteLog = (r: Repo) => git(r.remote, ['log', '--format=%s', 'main']).trim().split('\n');
const localReadme = (r: Repo) => fs.readFileSync(path.join(r.work, 'README.md'), 'utf8');

type Run = { code: number; log: string; results?: unknown };

function action(r: Repo, inputs: Record<string, string>, env: Record<string, string> = {}): Promise<Run> {
	const output = path.join(r.dir, 'github_output');
	fs.writeFileSync(output, '');
	const vars = Object.entries({ ...DEFAULTS, ...inputs }).map(([k, v]) => [`INPUT_${k.toUpperCase()}`, v]);
	const childEnv = { ...cleanEnv, TMPDIR: r.dir, GITHUB_OUTPUT: output, ...Object.fromEntries(vars), ...env };
	// Async: the feed server lives in this process and must keep answering while the action runs
	return new Promise((resolve) => {
		execFile(process.execPath, [DIST], { cwd: r.work, env: childEnv }, (err, stdout, stderr) => {
			const results = /^results<<(.+)\n([\s\S]*?)\n\1$/m.exec(fs.readFileSync(output, 'utf8'))?.[2];
			resolve({ code: err ? Number(err.code) : 0, log: stdout + stderr, results: results && JSON.parse(results) });
		});
	});
}

test('commits the updated README and pushes it to origin', async () => {
	const r = repo();
	const run = await action(r, { feed_list: `${base}/rss` });
	assert.equal(run.code, 0, run.log);
	assert.equal(remoteReadme(r), UPDATED);
	assert.deepEqual(remoteLog(r), [COMMIT, 'init']);
});

test('output_only sets the results output and leaves the README and remote alone', async () => {
	const r = repo();
	const some = await action(r, { feed_list: `${base}/rss`, output_only: 'true' });
	assert.equal(some.code, 0, some.log);
	assert.deepEqual(
		(some.results as { title: string }[]).map((p) => p.title),
		['Newer post', 'Older post'],
	);
	const none = await action(r, { feed_list: `${base}/empty`, output_only: 'true' });
	assert.equal(none.code, 0, none.log);
	assert.deepEqual(none.results, []);
	assert.equal(localReadme(r), README);
	assert.deepEqual(remoteLog(r), ['init']);
});

test('keepalive: zero posts after 50 quiet days pushes one empty commit, then nothing', async () => {
	const r = repo({ date: OLD });
	const first = await action(r, { feed_list: `${base}/empty` });
	assert.equal(first.code, 0, first.log);
	assert.deepEqual(remoteLog(r), [KEEPALIVE, 'init']);
	const second = await action(r, { feed_list: `${base}/empty` });
	assert.equal(second.code, 0, second.log);
	assert.deepEqual(remoteLog(r), [KEEPALIVE, 'init']);
	assert.equal(remoteReadme(r), README);
});
