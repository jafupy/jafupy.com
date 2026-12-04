# Astro Starter Kit: Minimal

## CMS and Vercel

Set `CMS_URL` to the CMS origin and `CMS_WEBHOOK_SECRET` to a shared secret
in the Vercel project. Set those same variables in `.env` for local development.
Manage the `blog`, `projects`, and `links` schemas in the CMS. The site's live
schemas in `src/live.config.ts` validate the API responses. Publish the entries
with their existing slugs to preserve links. The Markdown and JSON files under
`src/content/` can be used to populate those collections.

Set the CMS webhook URL to `https://jafupy.com/api/cms-webhook` and enter the
same shared secret. The webhook clears Vercel's ISR cache for affected articles
and indexes. The next request renders each affected page from published CMS
content. The production build does not fetch CMS content.

Publish miscellaneous destinations in `links` with a `title`, `href`, and
optional `keywords`. The Search button and Cmd/Ctrl+K open the command
palette. Search ranks published posts, projects, and links using BM25.
Vercel builds the search index on the first search and regenerates it after
the CMS webhook invalidates it.

```sh
npm create astro@latest -- --template minimal
```

<!-- ASTRO:REMOVE:START -->

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/withastro/astro/tree/latest/examples/minimal)
[![Open with CodeSandbox](https://assets.codesandbox.io/github/button-edit-lime.svg)](https://codesandbox.io/p/sandbox/github/withastro/astro/tree/latest/examples/minimal)
[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/withastro/astro?devcontainer_path=.devcontainer/minimal/devcontainer.json)

<!-- ASTRO:REMOVE:END -->

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
├── src/
│   └── pages/
│       └── index.astro
└── package.json
```

Astro looks for `.astro` or `.md` files in the `src/pages/` directory. Each page is exposed as a route based on its file name.

There's nothing special about `src/components/`, but that's where we like to put any Astro/React/Vue/Svelte/Preact components.

Any static assets, like images, can be placed in the `public/` directory.

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run build`           | Build the site to `./.vercel/output/`            |
| `npm run preview`         | Preview built static routes locally              |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

## Browser terminal: `/tty/snake/`

Vanilla-JS Ghostty terminal running the supplied Rust Snake as WASIX. Its writable
`/workspace` volume is backed by IndexedDB; a scoped PWA service worker caches the
terminal and bundled program for offline use.

```sh
bun install
bun run dev                    # Open /tty/snake/; offline caching is disabled in dev
bun run test:tty               # IndexedDB volume unit tests
bunx playwright install chromium
bun run test:tty:browser       # Production build + real-browser/offline tests
bun run build:snake            # Optional: rebuild the checked-in WASIX binary
```

See [terminal usage and persistence](docs/tty.md),
[hosting headers and offline deployment](docs/tty-hosting.md), and
[the Rust/WASIX build](programs/snake/WASIX.md). Production needs HTTPS and the
scoped COOP/COEP headers; deployment on an arbitrary static host without those
headers will not run WASIX.

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).
