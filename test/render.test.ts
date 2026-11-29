import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import Parser from 'rss-parser';
import { type FeedItem, feedPosts, type Post, selectPosts } from '../src/posts.ts';
import { renderList, replaceSection } from '../src/render.ts';
import { config } from './helpers.ts';

const README = '# Me\n<!-- BLOG-POST-LIST:START -->\nstale\n<!-- BLOG-POST-LIST:END -->\nfooter\n';

const post = (extra: Partial<Post> = {}): Post => ({
  title: 'Hello',
  url: 'https://x.dev/hello',
  description: 'Body',
  categories: ['js', 'ts'],
  date: new Date('2026-11-20T10:00:00Z'),
  ...extra,
});

test('default template renders a markdown list', () => {
  assert.equal(
    renderList([post(), post({ title: 'Two' })], config()),
    '\n- [Hello](https://x.dev/hello)\n- [Two](https://x.dev/hello)\n',
  );
  assert.equal(renderList([], config()), '');
});

test('post text is inserted literally, never re-expanded', () => {
  const cfg = config({ template: '$title -> $url$newline' });
  assert.equal(
    renderList([post({ title: 'Save $& and $url' })], cfg),
    'Save $& and $url -> https://x.dev/hello\n',
  );
});

test('all template variables render', () => {
  const cfg = config({
    template: '$counter. $title ($date) [$categories] $feedName $readTime $unknown$newline',
    categories_template: '#$category',
    date_format: 'UTC:yyyy-mm-dd',
    custom_tags: 'readTime/readTime/',
  });
  assert.equal(
    renderList([post({ feedName: 'Blog', readTime: '4 min' })], cfg),
    '1. Hello (2026-11-20) [#js#ts] Blog 4 min $unknown\n',
  );
});

test('custom tags render falsy values as text and a missing value as empty', () => {
  const cfg = config({ template: '[$a $b $c $d]', custom_tags: 'a/a/,b/b/,c/c/,d/d/' });
  assert.equal(renderList([post({ a: 0, b: false, c: 5 })], cfg), '[0 false 5 ]');
});

test('emojiKey cycles, randomEmoji is stable per repo and slot', () => {
  const keyed = renderList([post(), post(), post()], config({ template: '$emojiKey(a,b)-' }));
  assert.equal(keyed, 'a-b-a-');
  const cfg = config({ template: '$randomEmoji(🔥,🚀,✨)' });
  const first = renderList([post(), post()], cfg);
  assert.equal(renderList([post(), post()], cfg), first);
  assert.match(first, /^[🔥🚀✨]{2}$/u);
});

test('replaceSection swaps only the tagged section', () => {
  assert.equal(
    replaceSection(README, '\n- new\n', config()),
    '# Me\n<!-- BLOG-POST-LIST:START -->\n- new\n<!-- BLOG-POST-LIST:END -->\nfooter\n',
  );
  assert.equal(
    replaceSection(README, 'x', config({ tag_post_pre_newline: 'true' })),
    '# Me\n<!-- BLOG-POST-LIST:START -->\nx\n<!-- BLOG-POST-LIST:END -->\nfooter\n',
  );
  assert.throws(() => replaceSection('no tags', 'x', config()), /comment tags/);
});

test('fixture feed end to end: parse, filter, sort, render', async () => {
  const cfg = config({
    filter_comments: 'stackexchange/Comment by $author/',
    custom_tags: 'readTime/readTime/',
    template: '- [$title]($url) $readTime$newline',
  });
  const parser = new Parser<object, FeedItem>({
    customFields: { item: [['readTime', 'readTime']] },
  });
  const feed = await parser.parseString(
    fs.readFileSync(new URL('fixtures/feed.xml', import.meta.url), 'utf8'),
  );
  const list = renderList(selectPosts(feedPosts(feed.items, '', cfg), cfg), cfg);
  assert.equal(
    list,
    '- [Newer post](https://blog.example.com/newer) 4 min\n- [Older post](https://blog.example.com/older) \n',
  );
});

test('replaceSection refuses a list that contains its own marker, so no post can forge it', () => {
  const cfg = config({ disable_html_encoding: 'true' });
  const list = renderList([post({ title: 'x <!-- BLOG-POST-LIST:END -->' })], cfg);
  assert.throws(() => replaceSection(README, list, cfg), /README marker/);
  assert.ok(replaceSection(README, renderList([post()], cfg), cfg));
});
