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
	if (!status) return message;
	let hint = `The feed server answered HTTP ${status}. Check the URL, then check the site's feed setup or ask your blog platform.`;
	if (status === '503' || status === '403') {
		hint += ` If the site is behind Cloudflare or Akamai, allow the user agent "${cfg.userAgent}" or GitHub Actions IP ranges.`;
	}
	return `${message}. ${hint}`;
}

function remote(cfg: Config): string {
	const repo = process.env.GITHUB_REPOSITORY;
	if (!cfg.token || !repo) return 'origin';
	// Use a URL instead of rewriting the origin remote, so the token never lands in .git/config
	const url = new URL(`${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}.git`);
	url.username = 'x-access-token';
	url.password = cfg.token;
	return url.href;
}

async function pull(cfg: Config): Promise<void> {
	const branch = await git('branch', '--show-current');
	if (!branch) return; // detached HEAD: nothing to rebase onto
	// --autostash: an earlier step (e.g. another instance with skip_commit) may have left the README edited
	await git('pull', '--rebase', '--autostash', remote(cfg), branch);
}

async function push(cfg: Config): Promise<void> {
	try {
		await git('push', remote(cfg), 'HEAD');
	} catch (err) {
		const stderr = String((err as { stderr?: unknown }).stderr ?? '');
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
	// Keep going with the feeds that worked, but fail the job so the broken feed gets noticed
	if (results.some((r) => r.status === 'rejected')) core.setFailed('One or more feeds failed, see errors above.');

	const posts = selectPosts(all, cfg);

	// Before the zero-posts check, so later steps always get valid JSON ("[]" when nothing matched)
	if (cfg.outputOnly) {
		core.setOutput('results', posts);
		fs.writeFileSync(path.join(os.tmpdir(), 'blog_post_workflow_output.json'), JSON.stringify(posts));
		core.info('output_only: set the `results` output, README not touched.');
		return;
	}

	if (!cfg.skipCommit) await pull(cfg);

	let changed: string[] = [];
	if (posts.length === 0) {
		// Still fall through to keepalive: a quiet blog is exactly when the schedule needs it
		core.info('0 posts fetched, leaving the README alone.');
	} else {
		const list = renderList(posts, cfg);
		changed = cfg.readmePaths.filter((file) => {
			const before = fs.readFileSync(file, 'utf8');
			const after = replaceSection(before, list, cfg);
			if (after === before) return false;
			fs.writeFileSync(file, after);
			core.info(`Updated ${file}`);
			return true;
		});
	}

	if (cfg.skipCommit) return;
	if (changed.length) await commit(cfg, changed, cfg.commitMessage);
	else if (cfg.keepalive) await keepAlive(cfg);
	else core.info('No changes.');
}

run().catch((err) => core.setFailed(err instanceof Error ? err.message : String(err)));
