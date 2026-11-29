import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import * as core from '@actions/core';
import Parser from 'rss-parser';
import { type Config, readConfig } from './config.ts';
import { type FeedItem, feedPosts, type Post, selectPosts } from './posts.ts';
import { renderList, replaceSection } from './render.ts';

const KEEPALIVE_AFTER_DAYS = 50; // GitHub pauses scheduled workflows after 60 days without repo activity
const DAY_MS = 24 * 60 * 60 * 1000;

const execFileAsync = promisify(execFile);
const git = async (...args: string[]) => (await execFileAsync('git', args)).stdout.trim();

async function fetchItems(parser: Parser<object, FeedItem>, url: string, cfg: Config): Promise<FeedItem[]> {
	for (let attempt = 0; ; attempt++) {
		try {
			// fetch instead of parser.parseURL: its url.parse() prints DEP0169 once bundled into dist
			const res = await fetch(url, {
				headers: { 'User-Agent': cfg.userAgent, Accept: cfg.accept },
				signal: AbortSignal.timeout(60_000),
			});
			if (!res.ok) throw new Error(`Status code ${res.status}`); // format explainFeedError parses
			return (await parser.parseString(await res.text())).items;
		} catch (err) {
			if (attempt >= cfg.retries) throw err;
			core.info(`Fetching ${url} failed, retry ${attempt + 1} of ${cfg.retries}`);
			await sleep(cfg.retryWaitMs);
		}
	}
}

function explainFeedError(err: unknown, cfg: Config): string {
	const message = err instanceof Error ? err.message : String(err);
	const status = /^Status code (\d+)/.exec(message)?.[1];
	if (!status) {
		// fetch says only "fetch failed" and keeps the reason (ECONNREFUSED, ENOTFOUND, TLS) in cause.
		// For localhost the cause is an AggregateError with an empty message, so fall back to its code.
		const cause = err instanceof Error && err.cause instanceof Error ? err.cause : undefined;
		const reason = cause && (cause.message || (cause as NodeJS.ErrnoException).code);
		return reason ? `${message} (${reason})` : message;
	}
	let hint = `The feed server answered HTTP ${status}. Check the URL, then check the site's feed setup or ask your blog platform.`;
	if (status === '503' || status === '403') {
		hint += ` If the site is behind Cloudflare or Akamai, allow the user agent "${cfg.userAgent}" or GitHub Actions IP ranges.`;
	}
	return `${message}. ${hint}`;
}

async function remote(cfg: Config): Promise<string> {
	const origin = await git('remote', 'get-url', 'origin');
	// The checked-out repo, not GITHUB_REPOSITORY: a workflow may check out another repo (e.g. a profile README)
	if (!cfg.token || !origin.startsWith('https://')) return 'origin';
	// A URL instead of rewriting the origin remote, so the token never lands in .git/config
	const url = new URL(origin);
	url.username = 'x-access-token';
	url.password = cfg.token;
	return url.href;
}

async function pull(cfg: Config): Promise<void> {
	const branch = await git('branch', '--show-current');
	// Fail before committing: pushing a detached HEAD fails with a git error that does not say what to change
	if (!branch) {
		throw new Error(
			'Detached HEAD: no branch to push to. Check out a branch (actions/checkout with `ref: <branch>`, not a pull_request or tag event) or set skip_commit: true.',
		);
	}
	// --autostash: an earlier step (e.g. another instance with skip_commit) may have left the README edited.
	// GIT_REFLOG_ACTION: git pull otherwise writes its argv, token URL included, to .git/logs.
	await execFileAsync('git', ['pull', '--rebase', '--autostash', await remote(cfg), branch], {
		env: { ...process.env, GIT_REFLOG_ACTION: 'pull' },
	});
}

async function push(cfg: Config, retry = true): Promise<void> {
	try {
		await git('push', await remote(cfg), 'HEAD');
	} catch (err) {
		const stderr = String((err as { stderr?: unknown }).stderr ?? '');
		// Someone pushed between our pull and push: rebase onto their commit and push once more
		if (retry && /\((fetch first|non-fast-forward)\)/.test(stderr)) {
			core.info('Push rejected because the branch moved, pulling and pushing again.');
			await pull(cfg);
			return push(cfg, false);
		}
		if (/403|permission|denied/i.test(stderr)) {
			core.error('Push rejected. Add this to your workflow:\n\npermissions:\n  contents: write');
		}
		throw new Error(`git push failed: ${stderr}`);
	}
}

async function commit(cfg: Config, files: string[], message: string): Promise<void> {
	if (files.length) await git('add', '--', ...files);
	await git(
		'-c',
		`user.name=${cfg.committerName}`,
		'-c',
		`user.email=${cfg.committerEmail}`,
		'commit',
		...(files.length ? [] : ['--allow-empty']),
		'-m',
		message,
	);
	await push(cfg);
}

async function keepAlive(cfg: Config): Promise<void> {
	const daysSince = (Date.now() - Number(await git('log', '-1', '--format=%ct')) * 1000) / DAY_MS;
	if (daysSince < KEEPALIVE_AFTER_DAYS) {
		core.info(`No changes. Last commit was ${Math.floor(daysSince)} days ago, no keepalive needed.`);
		return;
	}
	core.info(`Last commit was ${Math.floor(daysSince)} days ago, making a keepalive commit.`);
	await commit(cfg, [], cfg.dummyCommitMessage);
}

export async function run(): Promise<void> {
	const cfg = readConfig((name) => core.getInput(name));
	if (cfg.token) core.setSecret(cfg.token);

	const parser = new Parser<object, FeedItem>({
		customFields: { item: Object.entries(cfg.customTags).map(([name, field]) => [field, name]) },
	});

	const results = await Promise.allSettled(
		cfg.feeds.map(async (url, i) => feedPosts(await fetchItems(parser, url, cfg), cfg.feedNames[i] ?? '', cfg)),
	);
	const all: Post[] = [];
	results.forEach((result, i) => {
		if (result.status === 'fulfilled') {
			core.info(`${cfg.feeds[i]}: ${result.value.length} posts`);
			all.push(...result.value);
		} else {
			core.error(`${cfg.feeds[i]} failed: ${explainFeedError(result.reason, cfg)}`);
		}
	});
	const failed = results.some((r) => r.status === 'rejected');
	if (failed) core.setFailed('One or more feeds failed, see errors above.');

	const posts = selectPosts(all, cfg);

	// Before the zero-posts check, so later steps always get valid JSON ("[]" when nothing matched)
	if (cfg.outputOnly) {
		core.setOutput('results', posts);
		fs.writeFileSync(path.join(os.tmpdir(), 'blog_post_workflow_output.json'), JSON.stringify(posts));
		core.info('output_only: set the `results` output, README not touched.');
		return;
	}

	// A feed that is down for one run must not drop its posts from the README, and push that
	if (failed) {
		core.info('README not updated because a feed failed.');
		return;
	}

	if (!cfg.skipCommit) await pull(cfg);

	let changed: string[] = [];
	if (posts.length === 0) {
		// Still fall through to keepalive: a quiet blog is exactly when the schedule needs it
		core.info('0 posts fetched, leaving the README alone.');
	} else {
		const list = renderList(posts, cfg);
		// Every file before writing any, so one without markers leaves all of them untouched
		const updates = cfg.readmePaths
			.map((file) => {
				const before = fs.readFileSync(file, 'utf8');
				return { file, before, after: replaceSection(before, list, cfg) };
			})
			.filter((u) => u.after !== u.before);
		for (const { file, after } of updates) {
			fs.writeFileSync(file, after);
			core.info(`Updated ${file}`);
		}
		changed = updates.map((u) => u.file);
	}

	if (cfg.skipCommit) return;
	if (changed.length) await commit(cfg, changed, cfg.commitMessage);
	else if (cfg.keepalive) await keepAlive(cfg);
	else core.info('No changes.');
}

run().catch((err) => core.setFailed(err instanceof Error ? err.message : String(err)));
