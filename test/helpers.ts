import { readConfig } from '../src/config.ts';

/** A Config built the way the action builds it, from string inputs. */
export const config = (inputs: Record<string, string> = {}) =>
  readConfig((name) => ({ feed_list: 'https://blog.example.com/rss', ...inputs })[name] ?? '', {
    GITHUB_REPOSITORY: 'someone/profile',
  });
