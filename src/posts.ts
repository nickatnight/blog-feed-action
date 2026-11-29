import * as core from '@actions/core';
import type Parser from 'rss-parser';
import type { Config } from './config.ts';

export type FeedItem = Parser.Item & { author?: string; [field: string]: unknown };

export type Post = {
	title: string;
	url: string;
	description: string;
	categories: string[];
	date?: Date;
	feedName?: string;
	[customTag: string]: unknown;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const COMMENT_HOSTS: Record<string, string> = {
	stackoverflow: 'stackoverflow.com',
	stackexchange: 'stackexchange.com', // feeds live on subdomains like math.stackexchange.com
};

const HTML_ENTITIES: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	"'": '&#39;',
	'"': '&quot;',
	'(': '&lpar;',
	')': '&rpar;',
};
export const escapeHtml = (s: string) => s.replace(/[&<>'"()]/g, (c) => HTML_ENTITIES[c]);

/** Unicode-aware: never splits an emoji or surrogate pair. 0 means no limit. */
export function truncate(s: string, max: number): string {
	if (!max) return s;
	const chars = [...s.trim()];
	return chars.length <= max ? s.trim() : `${chars.slice(0, max).join('').trim()}...`;
}

// RSS categories come as plain strings or as { _: text, $: attrs } when they carry a domain attribute
const categoryNames = (raw: unknown): string[] =>
	Array.isArray(raw)
		? raw
				.map((c) => (typeof c === 'string' ? c : (c as { _?: unknown })?._))
				.filter((c): c is string => typeof c === 'string' && c !== '')
		: [];

function isComment(item: FeedItem, cfg: Config): boolean {
	if (!item.link || !item.title) return false;
	let host: string;
	try {
		host = new URL(item.link).host;
	} catch {
		return false;
	}
	const author = item.author ?? item.creator ?? '';
	for (const [platform, prefix] of cfg.commentFilters) {
		const domain = COMMENT_HOSTS[platform];
		if (!domain || (host !== domain && !host.endsWith(`.${domain}`))) continue;
		if (item.title.startsWith(prefix.replaceAll('$author', author))) return true;
	}
	return false;
}

// isoDate is rss-parser's reading of pubDate, or of dc:date when an item has no pubDate
function dateOf(item: FeedItem): Date | undefined {
	const d = new Date((item.isoDate ?? item.pubDate ?? '').trim());
	return Number.isNaN(d.getTime()) ? undefined : d;
}

// new URL drops newlines and encodes spaces and < >. ( ) would close the markdown link early.
// Links new URL cannot parse (e.g. relative ones) get the same characters encoded here.
function safeUrl(link = ''): string {
	const trimmed = link.trim();
	const url = URL.canParse(trimmed) ? new URL(trimmed).href : trimmed;
	return url.replace(/[\s()<>"]/g, (c) => (c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c)));
}

function inDateRange(item: FeedItem, cfg: Config, now: Date): boolean {
	const f = cfg.dateFilter;
	const d = dateOf(item);
	if (!f || !d) return true; // a missing or unreadable date cannot be out of range
	if (f.kind === 'daysAgo') return d.getTime() >= now.getTime() - f.days * DAY_MS;
	const sameYear = d.getUTCFullYear() === now.getUTCFullYear();
	return f.kind === 'currentYear' ? sameYear : sameYear && d.getUTCMonth() === now.getUTCMonth();
}

/** One feed item -> one post. Returns null for items the user chose to drop; throws on invalid items. */
export function toPost(item: FeedItem, cfg: Config): Post | null {
	if (cfg.validate && cfg.sort && !(item.isoDate ?? item.pubDate)) {
		throw new Error(
			`"${item.title ?? item.link}" has no pubDate or dc:date. Set disable_sort or disable_item_validation.`,
		);
	}
	if (cfg.validate && !item.link) throw new Error(`"${item.title}" has no link.`);

	let title = item.title?.trim() ?? '';
	if (!title) {
		if (cfg.validate || cfg.skipItemsWithoutTitle) core.warning(`Feed item without a title: ${item.link ?? 'unknown link'}`);
		if (cfg.skipItemsWithoutTitle) return null;
		title = item.link ? `[No Title] - ${item.link.split('/').pop() || 'Post'}` : 'Post without title';
	}

	const customTags: Record<string, unknown> = {};
	for (const name of Object.keys(cfg.customTags)) if (item[name]) customTags[name] = item[name];

	let post: Post | null = {
		title: truncate(title, cfg.titleMaxLength),
		url: safeUrl(item.link),
		description: truncate(item.content || item.summary || '', cfg.descriptionMaxLength), // Atom may have only <summary>
		...customTags,
		categories: categoryNames(item.categories),
	};
	const date = dateOf(item);
	if (date) post.date = date;

	if (cfg.itemExec) {
		try {
			post = new Function('post', 'customTags', 'item', `${cfg.itemExec};return post;`)(post, customTags, item);
		} catch (err) {
			throw new Error(`item_exec failed: ${err instanceof Error ? err.message : err}`);
		}
		if (!post) return null;
	}

	if (cfg.htmlEncode) {
		for (const [key, value] of Object.entries(post)) {
			if (key !== 'url' && typeof value === 'string') post[key] = escapeHtml(value);
		}
		if (Array.isArray(post.categories)) post.categories = post.categories.map((c) => escapeHtml(String(c)));
	}
	return post;
}

export function feedPosts(items: FeedItem[], feedName: string, cfg: Config, now = new Date()): Post[] {
	const posts: Post[] = [];
	for (const item of items) {
		if (isComment(item, cfg) || !inDateRange(item, cfg, now)) continue;
		const post = toPost(item, cfg);
		if (!post) continue;
		if (feedName) post.feedName = feedName;
		posts.push(post);
	}
	return posts;
}

const byDate = (dir: number) => (a: Post, b: Post) => {
	if (!a.date || !b.date) return Number(!a.date) - Number(!b.date); // undated posts go last
	return dir * (a.date.getTime() - b.date.getTime());
};

/** All feeds combined -> the final list: dedupe, order, cap. */
export function selectPosts(posts: Post[], cfg: Config): Post[] {
	let out = posts;
	if (cfg.removeDuplicates) {
		const seen = new Set<string>();
		// Newest first, so the copy that survives is the latest one
		const kept = new Set(
			out.toSorted(byDate(-1)).filter((p) => {
				const keys = [`t:${p.title}`, `d:${p.description}`].filter((k) => k.length > 2);
				if (keys.some((k) => seen.has(k))) return false;
				for (const k of keys) seen.add(k);
				return true;
			}),
		);
		out = out.filter((p) => kept.has(p));
	}
	if (cfg.sort) {
		out = out.toSorted(byDate(cfg.sortOrder === 'asc' ? 1 : -1));
	} else if (cfg.reverse) {
		out = out.toReversed();
	}
	return out.slice(0, cfg.maxPostCount);
}
