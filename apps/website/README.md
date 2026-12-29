# vibest website

The landing page and the documentation, built with [TanStack Start](https://tanstack.com/start) (React) and served by
Cloudflare. The documentation pages are the files of `docs/` in the repository root that `published` in `markdown.ts`
names, rendered at build time. A link in them to any other repository file goes to GitHub. Every page is prerendered, so
no server renders anything.

## Design tokens

`src/tokens.css` is generated from `DESIGN.md` at the repository root:

```sh
pnpm --filter @vibest/ui design
```

It writes the colours (light and dark), radii, shadows, border widths and font names. Do not edit `src/tokens.css` by
hand; `@vibest/ui`'s design test checks that it matches `DESIGN.md`. Headline sizes, layout spacing and the five coding
agent colours for the V stay in `src/base.css`, `src/docs.css` and `src/landing/landing.css`.

## Develop

```sh
pnpm install              # in the repository root
pnpm --filter @vibest/website dev
pnpm --filter @vibest/website build     # writes the site to dist/client
pnpm --filter @vibest/website preview
npx wrangler@4.177.0 dev                # in apps/website, after a build: the site as Cloudflare serves it
```

## Landing page

`src/landing`. The page is built around the V mark and a single example (speeding up a shop's checkout) that plays step
by step. `src/landing/Install.tsx` holds the copyable command lines and the curl/npm/Bun switcher.

The screenshots are WebP files in `src/landing/media` (`herdr-app-{light,dark}.webp`, `herdr-agents-{light,dark}.webp`,
`desktop-{light,dark}.webp`). `public/card.jpg` is the exception: programs that show a link to the site ask for it by
its address, and not all of them read WebP.

## Cloudflare

`wrangler.jsonc` describes one Worker with static files only, at `vibest.dev` and `www.vibest.dev`. Cloudflare sends the
files of `dist/client`, and `404.html` for an address that does not exist.

Workers Builds deploys every change of `main`. Its settings are in the Cloudflare dashboard:

| Setting           | Value                               |
| ----------------- | ----------------------------------- |
| Worker            | `vibest-website`                    |
| Production branch | `main`                              |
| Root directory    | `apps/website`                      |
| Build command     | `pnpm build`                        |
| Deploy command    | `npx --yes wrangler@4.177.0 deploy` |
| Build variable    | `NODE_VERSION` = `24.22.1`          |
| Build watch paths | `apps/website/*`, `docs/*`          |
| Preview builds    | off                                 |

Cloudflare picks pnpm with Corepack, which Node.js 26 no longer brings, so the build runs on Node.js 24.

`www.vibest.dev` goes to `vibest.dev` through a Redirect Rule of the domain (template "Redirect from WWW to root").
Wrangler cannot create that rule.
