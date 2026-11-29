import dateFormat from 'dateformat';
import type { Config } from './config.ts';
import type { Post } from './posts.ts';

// $randomEmoji(a,b,c) | $emojiKey(a,b,c) | $name
const TOKEN = /\$(randomEmoji|emojiKey)\(([^)]*)\)|\$(\w+)/g;

// FNV-1a: stable across runs, so the same repo gets the same emoji for the same slot
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (const c of s) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 0x01000193);
  return h >>> 0;
}

const renderCategories = (categories: string[], template: string) =>
  template === 'default'
    ? categories.join(', ')
    : categories.map((c) => template.replace(/\$category\b/g, () => c)).join('');

// A custom tag holds any feed or item_exec value; an object prints as [object Object], as it always has
const tagText = (value: unknown) => String(value);

function renderItem(post: Post, index: number, cfg: Config): string {
  const vars: Record<string, string> = {};
  for (const tag of Object.keys(cfg.customTags))
    vars[tag] = post[tag] == null ? '' : tagText(post[tag]);
  Object.assign(vars, {
    title: post.title,
    url: post.url,
    description: post.description,
    date: post.date ? dateFormat(post.date, cfg.dateFormat) : '',
    counter: String(index + 1),
    feedName: post.feedName ?? '',
    categories: renderCategories(post.categories, cfg.categoriesTemplate),
    newline: '\n',
  });

  // One pass with a replacer function: post text is never re-scanned for $vars or $& patterns
  return cfg.template.replace(
    TOKEN,
    (match, fn: string | undefined, args: string, name: string) => {
      if (fn) {
        const choices = args.split(',').map((s) => s.trim());
        const pick = fn === 'emojiKey' ? index : hash(`${cfg.randSeed}${index}`);
        return choices[pick % choices.length];
      }

      return Object.hasOwn(vars, name) ? vars[name] : match;
    },
  );
}

export function renderList(posts: Post[], cfg: Config): string {
  if (cfg.template === 'default') {
    return posts.map((p) => `\n- [${p.title}](${p.url})`).join('') + (posts.length ? '\n' : '');
  }

  return posts.map((p, i) => renderItem(p, i, cfg)).join('');
}

/** Swaps whatever sits between <!-- TAG:START --> and <!-- TAG:END --> for `list`. */
export function replaceSection(readme: string, list: string, cfg: Config): string {
  // A post carrying the marker would end the section early, and the README would grow on every run
  if (list.includes(`<!-- ${cfg.tagName}:`)) {
    throw new Error(
      `A post contains the README marker "<!-- ${cfg.tagName}:", refusing to write. Check the feed, or keep HTML encoding on.`,
    );
  }

  const start = `<!-- ${cfg.tagName}:START`;
  const end = `<!-- ${cfg.tagName}:END`;
  const startAt = readme.indexOf(start);
  const openEnd = startAt === -1 ? -1 : readme.indexOf('-->', startAt);
  const endAt = openEnd === -1 ? -1 : readme.indexOf(end, openEnd);
  if (endAt === -1)
    throw new Error(`Couldn't find the comment tags in the README:\n${start} -->\n${end} -->`);
  const nl = cfg.tagPreNewline ? '\n' : '';
  return readme.slice(0, openEnd + 3) + nl + list + nl + readme.slice(endAt);
}
