import { attentionLink, attentionLinks } from "../../src/attention-links.ts"
import { answers } from "./case.ts"

const classify = answers("attentionLink", (i: { href: string }) => attentionLink(i.href))

const collect = answers("attentionLinks", (i: { texts: readonly string[] }) => attentionLinks(i.texts))

export const attentionLinksCases = () => [
  classify("an HTML file opens as a page", { href: "artifacts/first-screen.html" }),
  classify("an image file opens as a picture", { href: "./artifacts/phone.png" }),
  classify("any other local file opens as a document", { href: "artifacts/notes.md" }),
  classify("a file:// link with percent escapes decodes to its path", {
    href: "file:///work/shots/my%20page.htm#hero",
  }),
  classify("a document link keeps its line anchor and names the file", { href: "src/app.rs#L12-L20" }),
  classify("a document link keeps colon line numbers and names the file", { href: "src/app.rs:12:5" }),
  classify("a GitHub pull request link opens as a pull request", {
    href: "https://github.com/Acme/Vibest/pull/218/files",
  }),
  classify("an issue number opens as an issue", { href: "I-31" }),
  classify("an issue: prefix opens an issue by number or id", { href: "issue:31" }),
  classify("an issue id opens as an issue", { href: "iss_000000000001FixtureFixture" }),
  classify("another http or https address opens as a web address", {
    href: "https://example.com/docs/install?v=2#mac",
  }),
  classify("fragment-only and non-file schemes are ignored", { href: "mailto:person@example.com" }),
  collect("collects Markdown links in order, deduplicated, skipping code and images", {
    texts: [
      "Look at [v1](artifacts/first-screen.html), [v2](./artifacts/first-screen-b.html), and [phone](artifacts/phone.png).",
      "Ignore `not [code](artifacts/ignored.md)` and ![pic](artifacts/raw.png).\n\n```md\n[fenced](artifacts/fenced.md)\n```\n\nAlso [PR](https://github.com/acme/vibest/pull/218), [diff](https://github.com/Acme/Vibest/pull/218/files), [notes](artifacts/notes.md#top), [again](artifacts/notes.md), [issue](I-31), and [docs](https://example.com/docs/install).",
    ],
  }),
]
