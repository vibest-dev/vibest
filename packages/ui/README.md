# @vibest/ui

The web UI's components: [coss ui](https://coss.com/ui) (React on Base UI, Tailwind CSS v4) plus the vibest additions. Private; `apps/vibest-web` is its only consumer.

- `src/components`, `src/hooks`, `src/lib`: coss ui source as the shadcn CLI wrote it from the `@coss` registry (`components.json`).
- `src/vibest`: vibest additions, built only from coss tokens and components.
- `src/styles.css`: the Tailwind entry with the coss tokens for light and `.dark`.
- `src/index.ts`: the only entry views import.
- `gallery`: the components page, `pnpm --filter @vibest/ui gallery`.

`AnnotatedMarkdown` and `DiffView` are not here yet: they arrive with the Document and Changes views that use them.

## Adding or updating a coss component

```sh
pnpm --filter @vibest/ui ui:add @coss/<name> --overwrite
pnpm format
```

Review the diff against our copy, keep our edits, export the component from `src/index.ts`, and pin any dependency the CLI added to an exact version. The CLI files follow coss upstream rather than this repository's lint rules: `.oxlintrc.json` turns off `vibest/no-comments` and the style rules for these folders, and `tsconfig.json` sets `exactOptionalPropertyTypes: false`.

The tokens came from `@coss/style`. Our changes to the files the CLI wrote:

- `src/styles.css`: the system font stack instead of Inter and Geist (no font files), and `@source "./"` so an app's Tailwind build sees the classes in this package.

## The design tokens

`DESIGN.md` at the root of the repository holds the values of Vibest's look, by the names of coss ui. `script/design.ts` writes from it the constants, the colours and the two theme files of the desktop client, and `script/coss.ts` compares it with a revision of coss ui:

```sh
pnpm --filter @vibest/ui design
pnpm --filter @vibest/ui coss <clone of cosscom/ui> [--at <revision>] [--write]
```

`src/styles.css` does not take its values from there yet.

## Rule for views

Views compose this package and hold no styles. `vibest/no-view-style` refuses `className` and `style` in `apps/vibest-web/src`, and imports of `@base-ui/react`, `tailwind-merge`, `class-variance-authority` and `@vibest/ui/` subpaths; only `src/main.tsx` imports `@vibest/ui/styles.css`. A view that needs a new look gets a component or a variant here.

## Dark mode

`ThemeToggle` sets the `.dark` class on `<html>` from the `vibest-theme` value in `localStorage`, or from `prefers-color-scheme` when none is stored.
