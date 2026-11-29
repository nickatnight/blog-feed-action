import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../src/config.ts';
import { config } from './helpers.ts';

test('feed_list is required', () => {
	assert.throws(() => readConfig(() => ''), /feed_list is required/);
});

test('compound inputs parse into structured values', () => {
	const cfg = config({
		feed_list: 'https://a.dev/rss, https://b.dev/rss',
		feed_names: 'A,,C',
		custom_tags: 'readTime/readTime/,broken',
		filter_comments: 'stackoverflow/Remark by $author/,stackexchange',
		filter_dates: 'daysAgo/7/',
	});
	assert.deepEqual(cfg.feeds, ['https://a.dev/rss', 'https://b.dev/rss']);
	assert.deepEqual(cfg.feedNames, ['A', '', 'C']);
	assert.deepEqual(cfg.customTags, { readTime: 'readTime' });
	assert.deepEqual(
		[...cfg.commentFilters],
		[
			['stackoverflow', 'Remark by $author'],
			['stackexchange', 'Comment by $author'],
		],
	);
	assert.deepEqual(cfg.dateFilter, { kind: 'daysAgo', days: 7 });
});

test('daysAgo works without the trailing slash and rejects a missing number', () => {
	assert.deepEqual(config({ filter_dates: 'daysAgo/7' }).dateFilter, { kind: 'daysAgo', days: 7 });
	assert.throws(() => config({ filter_dates: 'daysAgo' }), /daysAgo\/<number>/);
});

test('defaults match action.yml when inputs are empty', () => {
	const cfg = config();
	assert.equal(cfg.maxPostCount, 5);
	assert.equal(cfg.sort, true);
	assert.equal(cfg.htmlEncode, true);
	assert.equal(cfg.tagName, 'BLOG-POST-LIST');
	assert.equal(cfg.randSeed, 'someone/profile');
});
