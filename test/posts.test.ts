import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type FeedItem, feedPosts, type Post, selectPosts, toPost, truncate } from '../src/posts.ts';
import { config } from './helpers.ts';

const item = (extra: Partial<FeedItem> = {}): FeedItem => ({
	title: 'Hello',
	link: 'https://blog.example.com/hello',
	pubDate: 'Fri, 20 Nov 2026 10:00:00 GMT',
	content: 'Body',
	...extra,
});

test('invalid items throw with a fix in the message', () => {
	assert.throws(() => toPost(item({ pubDate: undefined }), config()), /disable_sort/);
	assert.throws(() => toPost(item({ link: undefined }), config()), /no link/);
	assert.ok(toPost(item({ pubDate: undefined }), config({ disable_sort: 'true' })));
});

test('missing titles get a fallback, or are dropped on request', () => {
	assert.equal(toPost(item({ title: '' }), config())?.title, '[No Title] - hello');
	assert.equal(toPost(item({ title: '' }), config({ skip_items_without_title: 'true' })), null);
	const noValidation = config({ skip_items_without_title: 'true', disable_item_validation: 'true' });
	assert.equal(toPost(item({ title: '' }), noValidation), null);
});

test('text fields and categories are HTML-encoded, the url is not', () => {
	const post = toPost(
		item({ title: 'A <b>(x)</b>', link: 'https://x.dev/a?b=1&c=2', categories: ['<img src=x>'] }),
		config(),
	);
	assert.equal(post?.title, 'A &lt;b&gt;&lpar;x&rpar;&lt;/b&gt;');
	assert.deepEqual(post?.categories, ['&lt;img src=x&gt;']);
	assert.equal(post?.url, 'https://x.dev/a?b=1&c=2');
});

test('truncate does not split emoji', () => {
	assert.equal(truncate('👍👍👍', 2), '👍👍...');
	assert.equal(truncate('short', 10), 'short');
	assert.equal(truncate(' keep ', 0), ' keep ');
});

test('item_exec can edit or drop posts, and its errors are labelled', () => {
	assert.equal(toPost(item(), config({ item_exec: 'post.title = post.title.toUpperCase()' }))?.title, 'HELLO');
	assert.equal(toPost(item(), config({ item_exec: 'post = null' })), null);
	assert.throws(() => toPost(item(), config({ item_exec: 'nope(' })), /item_exec failed/);
});

test('comment filter matches stackexchange subdomains', () => {
	const comment = item({
		title: 'Comment by Nick on Q',
		link: 'https://math.stackexchange.com/q/1',
		creator: 'Nick',
	});
	const cfg = config({ filter_comments: 'stackexchange/Comment by $author/' });
	assert.deepEqual(feedPosts([comment, item()], '', cfg), [toPost(item(), cfg)]);
});

test('daysAgo filter keeps recent posts only', () => {
	const now = new Date('2026-11-28T00:00:00Z');
	const old = item({ pubDate: 'Wed, 01 Oct 2026 10:00:00 GMT' });
	const posts = feedPosts([old, item()], 'Blog', config({ filter_dates: 'daysAgo/30/' }), now);
	assert.equal(posts.length, 1);
	assert.equal(posts[0].feedName, 'Blog');
});

const post = (title: string, date?: string): Post => ({
	title,
	url: `https://x.dev/${title}`,
	description: '',
	categories: [],
	...(date && { date: new Date(date) }),
});

test('selectPosts sorts newest first with undated posts last, then caps', () => {
	const posts = [post('undated'), post('old', '2026-01-01'), post('new', '2026-06-01'), post('mid', '2026-03-01')];
	const titles = (cfg = {}) => selectPosts(posts, config(cfg)).map((p) => p.title);
	assert.deepEqual(titles(), ['new', 'mid', 'old', 'undated']);
	assert.deepEqual(titles({ sort_order: 'asc' }), ['old', 'mid', 'new', 'undated']);
	assert.deepEqual(titles({ max_post_count: '2' }), ['new', 'mid']);
	assert.deepEqual(titles({ disable_sort: 'true', reverse_order: 'true' }), ['mid', 'new', 'old', 'undated']);
});

test('remove_duplicates works across feeds', () => {
	const posts = [post('same', '2026-01-01'), post('other', '2026-01-02'), post('same', '2026-01-03')];
	assert.equal(selectPosts(posts, config({ remove_duplicates: 'true' })).length, 2);
});
