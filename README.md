# blog-feed-action

<p align="center">
  <a href="https://github.com/nickatnight/blog-feed-action/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/nickatnight/blog-feed-action/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://codecov.io/gh/nickatnight/blog-feed-action"><img alt="Coverage" src="https://codecov.io/gh/nickatnight/blog-feed-action/graph/badge.svg"></a>
  <a href="https://github.com/nickatnight/blog-feed-action/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/nickatnight/blog-feed-action"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/nickatnight/blog-feed-action"></a>
</p>

A GitHub Action that puts your latest blog posts (any RSS or Atom feed) in your README.

## Inspired by blog-post-workflow

This project took its inspiration from [blog-post-workflow](https://github.com/gautamkrishnar/blog-post-workflow) and takes the same inputs, so you can switch by changing one `uses:` line. It is an independent, MIT-licensed rewrite that shares no code with that project.

The architecture differences and bug fixes are listed in [#1](https://github.com/nickatnight/blog-feed-action/issues/1).

## Usage

Add the markers where the list should go:

```markdown
<!-- BLOG-POST-LIST:START -->
<!-- BLOG-POST-LIST:END -->
```

Then add a workflow:

```yaml
name: Latest blog posts
on:
  schedule:
    - cron: '0 8 * * *'
  workflow_dispatch:
permissions:
  contents: write
jobs:
  update-readme:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: nickatnight/blog-feed-action@v1
        with:
          feed_list: 'https://example.com/rss.xml'
```

Every input, with its default, is listed in [`action.yml`](action.yml).

## Templates

`template: default` renders `- [$title]($url)`. A custom template is rendered once per post:

```yaml
template: '$counter. [$title]($url) ($date)$newline'
```

| Variable | Value |
| --- | --- |
| `$title`, `$url`, `$description` | from the feed item |
| `$date` | publish date, formatted with `date_format` |
| `$counter` | 1, 2, 3... |
| `$feedName` | the matching entry in `feed_names` |
| `$categories` | categories, joined by `categories_template` |
| `$newline` | a line break |
| `$emojiKey(a,b,c)` | cycles through the list by position |
| `$randomEmoji(a,b,c)` | a stable pseudo-random pick per repo and position |
| `$<name>` | any field declared in `custom_tags` |

Post text is inserted as-is, so a title that contains `$url` or `$&` stays exactly as written.

## Development

```sh
pnpm install
pnpm build        # bundles to dist/index.cjs; commit it
pnpm test         # node:test, runs the TypeScript directly; test/action.test.ts runs dist/, so build first
pnpm typecheck
```

Releases: commit the built `dist/`, tag `vX.Y.Z`, and move the `v1` tag to it.

## License

MIT
