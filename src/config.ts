export type DateFilter =
  { kind: 'daysAgo'; days: number } | { kind: 'currentMonth' } | { kind: 'currentYear' };

export type Config = ReturnType<typeof readConfig>;

const list = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

// "name/value/" -> ["name", "value"]; anything else -> [input, undefined]
const compound = (s: string): [string, string | undefined] => {
  const m = /^([^/]+)\/(.*)\/$/.exec(s);
  return m ? [m[1], m[2]] : [s, undefined];
};

const int = (s: string, fallback: number) => {
  const n = Number.parseInt(s, 10);
  return Number.isNaN(n) ? fallback : n;
};

const float = (s: string, fallback: number) => {
  const n = Number.parseFloat(s);
  return Number.isNaN(n) ? fallback : n;
};

function parseDateFilter(s: string): DateFilter | null {
  if (s.includes('daysAgo')) {
    const days = /daysAgo\/(\d+)/.exec(s)?.[1]; // trailing "/" optional: "daysAgo/7" must not become 0 days
    if (!days)
      throw new Error(`filter_dates: expected daysAgo/<number>/, e.g. daysAgo/7/, got "${s}"`);
    return { kind: 'daysAgo', days: Number(days) };
  }

  if (s.includes('currentMonth')) return { kind: 'currentMonth' };
  if (s.includes('currentYear')) return { kind: 'currentYear' };
  if (s)
    throw new Error(
      `filter_dates: expected daysAgo/<number>/, currentMonth or currentYear, got "${s}"`,
    );
  return null;
}

/** Reads every action input once. Fallbacks mirror action.yml so local runs and tests behave the same. */
export function readConfig(
  getInput: (name: string) => string,
  env: Record<string, string | undefined> = process.env,
) {
  const get = (name: string, fallback = '') => getInput(name).trim() || fallback;
  const flag = (name: string) => get(name) === 'true';

  const feeds = list(get('feed_list'));
  if (feeds.length === 0)
    throw new Error('feed_list is required: a comma separated list of feed URLs');

  return {
    token: get('gh_token'),
    feeds,
    // not filtered: names line up with feeds by position, so "a,,b" must keep its gap
    feedNames: get('feed_names')
      .split(',')
      .map((x) => x.trim()),
    readmePaths: list(get('readme_path', './README.md')),
    maxPostCount: int(get('max_post_count'), 5),
    sort: !flag('disable_sort'),
    sortOrder: get('sort_order') === 'asc' ? 'asc' : 'desc',
    reverse: flag('reverse_order'),
    validate: !flag('disable_item_validation'),
    skipItemsWithoutTitle: flag('skip_items_without_title'),
    removeDuplicates: flag('remove_duplicates'),
    htmlEncode: !flag('disable_html_encoding'),
    commentFilters: new Map(
      list(get('filter_comments')).map((entry) => {
        const [platform, prefix] = compound(entry);
        return [platform, prefix ?? 'Comment by $author'] as const;
      }),
    ),
    dateFilter: parseDateFilter(get('filter_dates')),
    customTags: Object.fromEntries(
      list(get('custom_tags')).flatMap((entry) => {
        const [name, field] = compound(entry);
        return field ? [[name, field]] : [];
      }),
    ) as Record<string, string>,
    titleMaxLength: int(get('title_max_length'), 0),
    descriptionMaxLength: int(get('description_max_length'), 0),
    itemExec: get('item_exec'),
    template: get('template', 'default'),
    categoriesTemplate: get('categories_template', 'default'),
    dateFormat: get('date_format', 'UTC:ddd mmm dd yyyy h:MM TT'),
    tagName: get('comment_tag_name', 'BLOG-POST-LIST'),
    tagPreNewline: flag('tag_post_pre_newline'),
    randSeed: get('rand_seed') || env.GITHUB_REPOSITORY || '',
    userAgent: get('user_agent', 'rss-parser'),
    accept: get('accept_header', 'application/rss+xml'),
    retries: int(get('retry_count'), 0),
    retryWaitMs: float(get('retry_wait_time'), 1) * 1000,
    outputOnly: flag('output_only'),
    skipCommit: flag('skip_commit'),
    keepalive: flag('enable_keepalive'),
    commitMessage: get('commit_message', 'Updated with the latest blog posts'),
    committerName: get('committer_username', 'blog-post-bot'),
    committerEmail: get('committer_email', 'blog-post-bot@example.com'),
    dummyCommitMessage: get(
      'dummy_commit_message',
      'Keepalive: no new posts, keeping scheduled workflows enabled',
    ),
  };
}
