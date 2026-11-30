# rss-readme-action

<p align="center">
  <a href="https://github.com/nickatnight/rss-readme-action/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/nickatnight/rss-readme-action/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://codecov.io/gh/nickatnight/rss-readme-action"><img alt="Coverage" src="https://codecov.io/gh/nickatnight/rss-readme-action/graph/badge.svg"></a>
  <a href="https://github.com/nickatnight/rss-readme-action/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/nickatnight/rss-readme-action"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/nickatnight/rss-readme-action"></a>
</p>

A GitHub Action that puts your latest blog posts (any RSS or Atom feed) in your README.

## Inspired by blog-post-workflow

This project took its inspiration from [blog-post-workflow](https://github.com/gautamkrishnar/blog-post-workflow) and takes the same inputs, so you can switch by changing one `uses:` line. It is an independent, MIT-licensed rewrite that shares no code with that project.

The architecture differences and bug fixes are listed in [#1](https://github.com/nickatnight/rss-readme-action/issues/1).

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
      - uses: actions/checkout@v7
      - uses: nickatnight/rss-readme-action@v1
        with:
          feed_list: 'https://example.com/rss.xml'
```

Every input, with its default, is listed in [`action.yml`](action.yml).

## What happens on each run

- **A feed fails.** If any feed in `feed_list` fails to download or parse, the job fails and no README is changed, committed or pushed. No keepalive commit is made either. blog-post-workflow instead writes the posts from the feeds that worked, so a feed that is down for one run drops its posts from the README and brings them back in a second commit the next run. With `output_only`, the `results` output still holds the posts from the feeds that worked.
- **Several files.** With more than one `readme_path`, every file is rendered before any is written. If one is missing or has no markers, the job fails and none is changed.
- **Pushing.** The action pulls with `--rebase` before writing and pushes to the checked-out repo's `origin`, not to the repo that runs the workflow. If someone pushes to the branch in the meantime, it pulls again and pushes once more.
- **The token.** `gh_token` is used only when `origin` is an `https` URL on the GitHub server (`GITHUB_SERVER_URL`, `github.com` by default). For an ssh origin, a mirror or any other host, the token is not sent and git uses the credentials `origin` already has.
- **Detached HEAD.** On `pull_request` or tag events, or after checking out a SHA, there is no branch to push to. A run with nothing to commit still succeeds. A run with a README change or a keepalive due fails and says to check out a branch or set `skip_commit: true`.
- **Feed content.** Links go through the URL parser, and spaces, `( ) < > "` in them are percent-encoded, so a link cannot break the Markdown list. Line breaks in titles become single spaces, except when `custom_tags` defines a tag named `title`. If a post would still put this section's marker comment into the README, which only `disable_html_encoding: true` allows, the job fails and the README is not changed.

## Templates

`template: default` renders `- [$title]($url)`. A custom template is rendered once per post:

```yaml
template: '$counter. [$title]($url) ($date)$newline'
```

| Variable                         | Value                                             |
| -------------------------------- | ------------------------------------------------- |
| `$title`, `$url`, `$description` | from the feed item                                |
| `$date`                          | publish date, formatted with `date_format`        |
| `$counter`                       | 1, 2, 3...                                        |
| `$feedName`                      | the matching entry in `feed_names`                |
| `$categories`                    | categories, joined by `categories_template`       |
| `$newline`                       | a line break                                      |
| `$emojiKey(a,b,c)`               | cycles through the list by position               |
| `$randomEmoji(a,b,c)`            | a stable pseudo-random pick per repo and position |
| `$<name>`                        | any field declared in `custom_tags`               |

Post text is inserted as-is, so a title that contains `$url` or `$&` stays exactly as written.

## Development

```sh
pnpm install
pnpm build        # bundles to dist/index.cjs; commit it
pnpm test         # node:test, runs the TypeScript directly; test/action.test.ts runs dist/, so build first
pnpm typecheck
pnpm lint         # ESLint with typescript-eslint; CI fails on any error
pnpm format       # Prettier rewrites files in place
pnpm format:check # what CI runs; fails on any unformatted file
```

`.git-blame-ignore-revs` lists the commits that only reformatted code. GitHub's blame skips them. To skip them in local `git blame` too, run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once.

`package.json` installs TypeScript twice on purpose. `@typescript/native` is TypeScript 7 and provides `tsc` for `pnpm typecheck`. `typescript` is an alias for `@typescript/typescript6`, the TypeScript 6 API, and only typescript-eslint loads it. typescript-eslint does not support TypeScript 7, and TypeScript 7 has no JavaScript API. Do not change `typescript` back to `^7`, or `pnpm lint` fails with `typescript-eslint does not support TS 7.0`. Remove both aliases once typescript-eslint supports the TypeScript 7.1 API ([typescript-eslint#10940](https://github.com/typescript-eslint/typescript-eslint/issues/10940)).

CI pins every action to a full commit SHA with its release in a trailing comment (`uses: actions/checkout@<sha> # v7.0.1`), so a moved tag cannot change what runs. Dependabot opens a weekly PR that bumps the SHA and the comment together. Pin any action you add the same way. `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha` prints the SHA. CI does not yet reject a tag ref, so review catches it.

Releases: commit the built `dist/`, tag `vX.Y.Z`, and move the `v1` tag to it.

## License

MIT
