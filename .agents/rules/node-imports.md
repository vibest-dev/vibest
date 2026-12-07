# Node Builtin Imports

Enforced by `unicorn/prefer-node-protocol` and `vibest/node-import-style` (`tools/oxlint/imports/node-import-style.mjs`), whose
messages give the fix: one default `node:` import under the module's canonical name, members called at the use site.
`vibest/no-restricted-disable` refuses a directive that switches them off. Type-only imports are exempt.
