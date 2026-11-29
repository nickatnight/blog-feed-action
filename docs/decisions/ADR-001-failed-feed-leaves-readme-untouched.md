# ADR-001: A failed feed leaves every README untouched

## Status

Accepted

## Date

2026-11-28

## Context

The action downloads every feed in `feed_list`, merges the posts, writes them between the README markers, then commits and pushes. Feeds fail for ordinary reasons: a 503 from a CDN, a timeout, a feed that is briefly invalid.

blog-post-workflow, whose inputs this action accepts, keeps going when a feed fails. It writes the posts from the feeds that worked, commits and pushes, and fails the job. The first release of this action did the same. The audit of that release (finding #4) showed what this costs a user with two feeds, A and B:

1. B answers 503 for one scheduled run.
2. B's posts are removed from the README, and that commit is pushed.
3. On the next good run, B's posts come back in a second commit.

A flaky feed therefore loses content for a day and adds two commits to the profile repo each time it fails. The README does not record which feed each line came from, so the action cannot keep B's old lines while it replaces A's.

## Decision

If any feed fails, the action writes no README, makes no commit, no push and no keepalive commit, and the job fails. With `output_only`, the `results` output is still set from the feeds that worked, because no file is written in that mode.

The user approved this at Gate 1 of the audit job on 2026-11-28.

## Alternatives considered

### Match blog-post-workflow (write the posts from the feeds that worked)

- Pros: the same behaviour as upstream, and a README with one dead feed still gets new posts from the others.
- Cons: the content loss and the commit churn described above.
- Rejected: a profile README losing posts on every transient error is the worse failure for the users this action targets.

### Write the README but skip the commit

- Pros: no commit churn.
- Cons: the working tree is left changed, and a later step or a `skip_commit` workflow commits the partial list anyway.
- Rejected: it moves the problem instead of removing it.

### Add an input to choose the behaviour

- Pros: users who prefer upstream's behaviour keep it.
- Cons: the audit spec rules out new inputs, and an input for this is one more thing to document and test.
- Rejected for now. It can be added later without breaking anyone, because the default would stay as decided here.

## Consequences

- A feed that is down for one run costs nothing: the README stays as it was and the next good run updates it.
- A feed that is down for good blocks every update until it is fixed or removed from `feed_list`. The failed job tells the user which feed failed and why (HTTP status with a hint, or the network error).
- Runs with a failed feed make no keepalive commit. A feed that stays broken for 60 days lets GitHub pause the scheduled workflow, but the user has had a failed job on every run before that.
- This is a behaviour difference from blog-post-workflow. It is listed in the README and should be listed in the repo's issue #1, which tracks the differences.
- To reverse it, restore the write-what-worked path in `src/main.ts` (the `anyFeedFailed` early return) and the integration test `when any feed fails: ...` in `test/action.test.ts`, and supersede this ADR.
