# vibest website

The landing page and the documentation, built with [TanStack Start](https://tanstack.com/start) (React) and deployed to
Vercel. The documentation pages are the files of `docs/` in the repository root that `published` in `markdown.ts` names,
rendered at build time. A link in them to any other repository file goes to GitHub. Every page is prerendered.

## Develop

```sh
pnpm install              # in the repository root
pnpm --filter @vibest/website dev
pnpm --filter @vibest/website build     # writes .vercel/output (Vercel Build Output API)
pnpm --filter @vibest/website preview
```

## Vercel project

The build uses Nitro's `vercel` preset (`vite.config.ts`), so it writes `.vercel/output`, which Vercel deploys as
is. The project needs no `vercel.json`. Connect it once in the Vercel dashboard:

| Setting                                                    | Value                                                                                                                        |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Git repository                                             | `vibest-dev/vibest` (Git integration), production branch `main`                                                              |
| Root Directory                                             | `apps/website`                                                                                                               |
| Include files outside the root directory in the Build Step | Enabled (the docs pages are read from `docs/`)                                                                               |
| Framework Preset                                           | TanStack Start (or Other; the build output decides)                                                                          |
| Install Command                                            | default (`pnpm install`, run in the repository root)                                                                         |
| Build Command                                              | `pnpm build`                                                                                                                 |
| Output Directory                                           | default (the build writes `.vercel/output`)                                                                                  |
| Node.js Version                                            | 26.x                                                                                                                         |
| Environment variable                                       | `ENABLE_EXPERIMENTAL_COREPACK=1`, so Vercel installs with the pnpm version in the root `package.json` `packageManager` field |
