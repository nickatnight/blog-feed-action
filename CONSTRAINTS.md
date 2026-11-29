# Constraints

Last reviewed: 2026-11-29 (emgee job 002: Lint and Format rows, TypeScript alias exception)

## Floor (always enforced)

- No new suppression comments: `@ts-ignore`, `@ts-expect-error`, `biome-ignore`, `eslint-disable`
- No unimplemented stubs or empty `catch {}` that swallow a failure
- No skipped (`.skip`, `todo`) or deleted tests without a reason in the commit message
- No secrets in source, tests, fixtures or logs; tokens never written under `.git/`
- `dist/index.cjs` is rebuilt and committed with every source change
- This file does not get weakened to make a change pass

## Enforced with numbers

| Dimension               | Rule                                                  | Checked by                                  | Runs at          |
| ----------------------- | ----------------------------------------------------- | ------------------------------------------- | ---------------- |
| Types                   | Zero type errors                                      | `pnpm typecheck`                            | every commit, CI |
| Tests                   | All pass, none skipped                                | `pnpm test`                                 | every commit, CI |
| Lint                    | Zero ESLint errors                                    | `pnpm lint`                                 | every commit, CI |
| Format                  | No unformatted files                                  | `pnpm format:check`                         | every commit, CI |
| Bundle in sync          | No diff and no untracked files in `dist/` after build | `pnpm build && git status --porcelain dist` | every commit, CI |
| Dependencies (external) | No known vulnerability at high or above               | `pnpm audit --audit-level high`             | CI               |

## Measured, not yet enforced

| Metric                                          | Today                                                    | Direction                      |
| ----------------------------------------------- | -------------------------------------------------------- | ------------------------------ |
| Line coverage of loaded files (`pnpm coverage`) | 99.0% (excludes `src/main.ts`, which no unit test loads) | must not fall                  |
| Runtime dependencies                            | 3                                                        | must not grow without approval |

## Exceptions

- 2026-11-29, `typescript` resolves to `@typescript/typescript6` (the TypeScript 6 API), and `tsc` comes from `@typescript/native` (TypeScript 7). typescript-eslint supports the TypeScript API only below 6.1, and TypeScript 7.0 has no JavaScript API. `pnpm typecheck` still runs TypeScript 7. Remove both aliases when typescript-eslint supports the TypeScript 7.1 API (typescript-eslint#10940).
