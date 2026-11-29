import type { FeedItem, Post } from './posts.ts';

// No cause: explainFeedError prints a cause's message, and this message already holds it
class ItemExecError extends Error {}

export function runItemExec(
  code: string,
  post: Post,
  customTags: Record<string, unknown>,
  item: FeedItem,
): Post | null {
  try {
    const itemExec = new Function('post', 'customTags', 'item', `${code};return post;`) as (
      post: Post,
      customTags: Record<string, unknown>,
      item: FeedItem,
    ) => Post | null;
    return itemExec(post, customTags, item);
  } catch (err) {
    throw new ItemExecError(
      `item_exec failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
