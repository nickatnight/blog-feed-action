import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import Parser from 'rss-parser';
import {
  type FeedItem,
  feedPosts,
  type Post,
  selectPosts,
  toPost,
  truncate,
} from '../src/posts.ts';
import { renderList, replaceSection } from '../src/render.ts';
import { config } from './helpers.ts';

const parse = async (xml: string) => (await new Parser<object, FeedItem>().parseString(xml)).items;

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
  const noValidation = config({
    skip_items_without_title: 'true',
    disable_item_validation: 'true',
  });
  assert.equal(toPost(item({ title: '' }), noValidation), null);
  assert.equal(
    toPost(item({ title: '' }), config({ disable_item_validation: 'true' }))?.title,
    '[No Title] - hello',
  );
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
  assert.equal(
    toPost(item(), config({ item_exec: 'post.title = post.title.toUpperCase()' }))?.title,
    'HELLO',
  );
  assert.equal(toPost(item(), config({ item_exec: 'post = null' })), null);
  assert.throws(() => toPost(item(), config({ item_exec: 'nope(' })), /item_exec failed/);
  assert.throws(() => toPost(item(), config({ item_exec: "throw new Error('boom')" })), {
    message: 'item_exec failed: boom',
  });
  assert.throws(() => toPost(item(), config({ item_exec: "throw 'boom'" })), {
    message: 'item_exec failed: boom',
  });
});

test('item_exec sees the custom tags and the raw feed item', () => {
  const cfg = config({
    custom_tags: 'readTime/readTime/',
    item_exec: 'post.title = `${customTags.readTime} ${item.guid}`',
  });
  assert.equal(toPost(item({ readTime: '5 min', guid: 'g1' }), cfg)?.title, '5 min g1');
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
  const posts = [
    post('undated'),
    post('old', '2026-01-01'),
    post('new', '2026-06-01'),
    post('mid', '2026-03-01'),
  ];
  const titles = (cfg = {}) => selectPosts(posts, config(cfg)).map((p) => p.title);
  assert.deepEqual(titles(), ['new', 'mid', 'old', 'undated']);
  assert.deepEqual(titles({ sort_order: 'asc' }), ['old', 'mid', 'new', 'undated']);
  assert.deepEqual(titles({ max_post_count: '2' }), ['new', 'mid']);
  assert.deepEqual(titles({ disable_sort: 'true', reverse_order: 'true' }), [
    'mid',
    'new',
    'old',
    'undated',
  ]);
});

test('remove_duplicates works across feeds', () => {
  const posts = [
    post('same', '2026-01-01'),
    post('other', '2026-01-02'),
    post('same', '2026-01-03'),
  ];
  assert.equal(selectPosts(posts, config({ remove_duplicates: 'true' })).length, 2);
});

test('a feed link cannot end the markdown link or forge the README markers', () => {
  const cfg = config();
  const links = [
    'https://x.dev/a?<!-- BLOG-POST-LIST:END -->',
    'https://x.dev/a_(b)\n# Injected heading',
    '/relative (x) <!-- BLOG-POST-LIST:END -->',
  ];
  const posts = feedPosts(
    links.map((link) => item({ link })),
    '',
    cfg,
  );
  assert.equal(posts.length, links.length);
  for (const p of posts) assert.doesNotMatch(p.url, /[\s()<>"]/);
  assert.equal(toPost(item({ link: 'https://x.dev/a_(b)' }), cfg)?.url, 'https://x.dev/a_%28b%29');
  assert.equal(toPost(item({ link: 'https://x.dev/a\nb' }), cfg)?.url, 'https://x.dev/ab'); // still the right page
  assert.equal(toPost(item({ link: '/a"b' }), cfg)?.url, '/a%22b');
  assert.equal(toPost(item({ link: '/posts/(x) y' }), cfg)?.url, '/posts/%28x%29%20y');

  const readme = '<!-- BLOG-POST-LIST:START -->\n<!-- BLOG-POST-LIST:END -->\n';
  const once = replaceSection(readme, renderList(posts, cfg), cfg);
  assert.equal(replaceSection(once, renderList(posts, cfg), cfg), once);
});

test('items dated only with dc:date are kept, dated and filtered by that date', async () => {
  const items = await parse(
    fs.readFileSync(new URL('fixtures/dc-date.xml', import.meta.url), 'utf8'),
  );
  const cfg = config({ filter_dates: 'daysAgo/30/' });
  const [post] = feedPosts(items, '', cfg, new Date('2026-11-28T00:00:00Z'));
  assert.deepEqual(post.date, new Date('2026-11-20T10:00:00Z'));
  assert.deepEqual(feedPosts(items, '', cfg, new Date('2027-06-01T00:00:00Z')), []);
});

test('Atom entries with only a summary use it as the description', async () => {
  const items = await parse(
    '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>Post</title><link href="https://a.dev/p"/><updated>2026-11-20T10:00:00Z</updated><summary>Short summary</summary></entry></feed>',
  );
  assert.equal(feedPosts(items, '', config())[0].description, 'Short summary');
  assert.equal(toPost(item({ content: '', summary: 'S' }), config())?.description, 'S');
});

test('an untitled item logs a warning only when validation is on', (t) => {
  const write = t.mock.method(process.stdout, 'write', () => true);
  const warnings = (cfg: ReturnType<typeof config>) => {
    write.mock.resetCalls();
    toPost(item({ title: '' }), cfg);
    return write.mock.calls.filter((c) => String(c.arguments[0]).startsWith('::warning::')).length;
  };

  const withValidation = warnings(config());
  const withoutValidation = warnings(config({ disable_item_validation: 'true' }));
  write.mock.restore();
  assert.equal(withValidation, 1);
  assert.equal(withoutValidation, 0);
});

test('date filters keep posts whose date is missing or unreadable', () => {
  const now = new Date('2026-11-28T00:00:00Z');
  const items = [
    item({ title: 'unreadable', pubDate: 'not a date' }),
    item({ title: 'missing', pubDate: undefined }),
  ];
  for (const filter_dates of ['daysAgo/30/', 'currentMonth', 'currentYear']) {
    const posts = feedPosts(items, '', config({ filter_dates, disable_sort: 'true' }), now);
    assert.deepEqual(
      posts.map((p) => p.title),
      ['unreadable', 'missing'],
      filter_dates,
    );
  }
});

test('remove_duplicates keeps the newest copy, whatever the order', () => {
  const posts = [
    post('same', '2026-01-01'),
    post('other', '2026-01-02'),
    post('same', '2026-01-03'),
  ];
  const orders: Record<string, string>[] = [
    {},
    { sort_order: 'asc' },
    { disable_sort: 'true' },
    { disable_sort: 'true', reverse_order: 'true' },
  ];
  for (const order of orders) {
    const kept = selectPosts(posts, config({ remove_duplicates: 'true', ...order })).find(
      (p) => p.title === 'same',
    );
    assert.deepEqual(kept?.date, new Date('2026-01-03'), JSON.stringify(order));
  }
});

test('undated posts go last in feed order, whichever way dated posts sort', () => {
  const posts = [
    post('undated-1'),
    post('new', '2026-06-01'),
    post('undated-2'),
    post('old', '2026-01-01'),
  ];
  const titles = (cfg = {}) => selectPosts(posts, config(cfg)).map((p) => p.title);
  assert.deepEqual(titles(), ['new', 'old', 'undated-1', 'undated-2']);
  assert.deepEqual(titles({ sort_order: 'asc' }), ['old', 'new', 'undated-1', 'undated-2']);
});

test('a url custom tag or item_exec cannot bring an unsafe link back', () => {
  const hostile = 'https://x.dev/?<!-- BLOG-POST-LIST:END -->\n# H';
  const viaTag = toPost(item({ url: hostile }), config({ custom_tags: 'url/origLink/' }));
  const viaExec = toPost(item(), config({ item_exec: `post.url = ${JSON.stringify(hostile)}` }));
  for (const post of [viaTag, viaExec]) {
    assert.ok(post?.url);
    assert.doesNotMatch(post.url, /[\s()<>"]/);
  }
});

test('a newline in a title cannot start new markdown', () => {
  assert.equal(
    toPost(item({ title: 'x\n\n# Injected heading' }), config())?.title,
    'x # Injected heading',
  );
});
