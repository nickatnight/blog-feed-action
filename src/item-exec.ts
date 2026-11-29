import type { FeedItem, Post } from './posts.ts';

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
    throw new Error(`item_exec failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
