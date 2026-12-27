# Public Documentation Site

> Chinese version: [documentation-site.zh_cn.md](./documentation-site.zh_cn.md)

The public documentation site is a standalone VitePress project under
`docs-site/`. Its dependencies, lockfile, build commands, and CI workflow are
separate from the Farming application. Durable architecture and maintainer
contracts remain under `docs/`.

## Content Boundary

The public site contains task-oriented user documentation for behavior that is
ready to explain and support. Draft-only surfaces stay out of the site.
Implemented capabilities that still lack representative real-world cases may
be documented only in the experimental section and must carry a visible
experimental notice.

The site publishes mirrored Chinese and English user documentation. Chinese
pages live under `docs-site/cn/`, English pages under `docs-site/en/`, and the
locale switch remains available in both languages. Switching locale keeps the
current page path when the translated counterpart exists. A user-facing
content change updates both versions in the same commit unless it is
explicitly language-specific.

## Presentation Contract

The site is a documentation entry point, not a product marketing page. Keep the
homepage concise and task-oriented: a short user-facing introduction, the Code
and CRT entry points, then common capabilities, plugins, and workflows. Keep
operational product screenshots on the pages that explain those interfaces;
the homepage hero may use restrained theme-specific brand artwork. Code and CRT
are the two primary interfaces. Browser and other optional capabilities belong
under plugins or experimental features and must not be presented as equivalent
top-level products.

Use the warm Farming visual identity lightly in the hero while keeping reading
surfaces quiet and high-contrast. Prefer system fonts, stable layouts, modest
cards, and direct user language. Avoid invented slogans, oversized promotional
sections, customer-proof patterns, or repeated feature inventories. Screenshots
should explain a specific workflow or interface; they are evidence, not a
substitute for documentation.

The Agent Swarm demo follows the desktop and phone demo and the feature cards.
It labels the sample data and uses the product's Kanban styles and control order.
The board starts in stage-flow replay when visible. Replay and
the live board show the same task handoffs. At a given viewport size, automatic
updates keep column widths, row positions and the demo height stable. Manual
playback controls take precedence over automatic playback. Embedded demos must leave the reader's
keyboard focus and page position alone until the reader interacts with them.

On narrow screens, the navigation title truncates to keep search, appearance,
and menu controls reachable in every locale.

The installation command panel uses one theme surface for its method controls,
copy action, and code. Its compact header contains the controls; commands use
15px monospace text with 26px line height on desktop, and 14px text with 24px line
height on smaller screens. Code has a transparent background and wraps on narrow
screens. The header keeps installation methods on the left, environment requirements
and the directory-install script download aligned to the right beside the copy action. The header remains a single row. On narrow screens, the options and context scroll
horizontally while the copy action stays visible, keeping all information inside the panel.

Screenshots in documentation articles open in an enlarged viewer. The viewer
must support pointer and keyboard activation, an explicit close control,
`Escape`, backdrop dismissal, focus restoration, and bounded display on mobile.
Images that already act as links keep their original navigation behavior.
Pages display quality-95 WebP derivatives and the enlarged viewer opens the
original PNG. The PNG captures remain the source of truth; the documentation
build regenerates WebP files, including homepage artwork. README display WebPs
are checked into the repository and regenerated with
`cd docs-site && npm run images:readme` after their PNG sources change. The site publishes the same files under
`docs/products/`. Use the full documentation site URL for README previews so
readers can load them without access to GitHub’s raw file host.

The homepage garden uses the same flower, bee artwork, and flight behavior as
About. The conversation runs locally in the page and visiting the flower has
no GitHub action. To refresh the two README animations and stills, build the
site first, then run `node scripts/capture-docs-garden.mjs` from the repository
root with Playwright Chromium and `img2webp` installed. The standard image
generator preserves animated WebPs.

The quick start is an executable, numbered task flow rather than a feature
inventory. Each major step states an observable checkpoint, while prerequisites,
authenticated URL handling, Session persistence, and verification remain
explicit. Article pages expose actions to copy the exact source Markdown and to
open a documentation issue prefilled with the public page and source location.

Theme-specific sharing uses the `?theme=dark` and `?theme=light` query
parameters. A valid parameter is applied before the page renders. Once a URL
contains a theme parameter, theme switches and in-site navigation keep the URL
aligned with the active appearance. Plain URLs remain unchanged until the user
switches appearance.

## Local Commands

```bash
cd docs-site
npm ci
npm run dev
npm run build
npm run preview
```

`npm run build` is the authoritative link and static-build check. Product
screenshots shared by both locales live under `docs-site/public/cn/assets/`; keep
them anonymous and free of private hosts, tokens, and draft-only UI.

Regenerate product screenshots from the repository root:

```bash
npm run docs:product:screenshots
```

Capture selected dark-appearance variants without replacing the light files:

```bash
FARMING_SCREENSHOT_APPEARANCE=dark \
FARMING_SCREENSHOT_FILES=05-mobile-agent-chat.png,11-code-agent-process.png \
npm run docs:product:screenshots
```

This command captures the real built Farming UI with anonymous, deterministic
workspaces and Agent fixtures. It updates the canonical product screenshots and
synchronizes the public-site selections into `docs-site/public/cn/assets/`. Do not
replace these captures with manually composed mockups. Set
`FARMING_SCREENSHOT_APPEARANCE` to `light`, `dark`, or `paper`, and
`FARMING_SCREENSHOT_LOCALE=en` for English-specific images. Dark and Paper
captures use `-dark` and `-paper` suffixes; natively dark surfaces such as
Farming CRT keep their canonical filename.

The same command captures the Farming Browser plugin and Viewer, preparing the
pinned source Browser runtime when no explicit executable is supplied. Each run
uses an isolated temporary Config and removes its Agents, Browser resources,
processes, and temporary workspace after capture, including failure paths.
Existing images remain in place until their replacements are captured.

After refreshing PNG sources, run `npm run images:readme`, `npm run build`, and
`npm run verify:images` from `docs-site/` to regenerate README and public-site
WebP derivatives and verify image references and dimensions.

Do not add documentation-site dependencies to the root `package.json`, use an
npm workspace, or make the Farming application build depend on this project.

## Publishing

Below the quick-start actions, the home hero offers npm and user-directory
installation. npm is selected initially for hosts with a supported Node.js;
the user-directory option supplies a private runtime for missing Node.js or
supported older Linux hosts. The npm selection exposes install and start commands. Directory installation exposes
four separate commands in one copyable block: download `farming_install.sh`, install
with `--dir`, enter the installation directory, and start with `./farming daemon`.
Switching methods clears
copy feedback; clipboard failures leave the selected commands available to copy
manually. Neither method configures the user's shell environment.

The documentation
build copies `bin/install.sh` verbatim to the public `farming_install.sh` endpoint, retaining `install.sh` as an alias;
the script has one source owner and is also included in npm packages. The
directory-install panel and installation article also offer a browser download
of that same script, with instructions to transfer and execute the file on the
target host. Downloading through another machine does not disable package-registry
TLS or integrity verification. The first
publication of this entry requires an npm release carrying the private runtime
dependencies and Linux compatibility libraries. Deployment keeps the existing
site until npm's latest version advertises installer support; a successful
Publish Release workflow triggers the documentation workflow again.

`.github/workflows/docs.yml` builds the site from `main` and deploys the static
artifact to GitHub Pages. The repository Pages source must be set to GitHub
Actions. The default project-site base path is `/farming/`; a future custom
domain can override it through `FARMING_DOCS_BASE`.
The canonical origin and sitemap host can be changed through
`FARMING_DOCS_ORIGIN`.

Published pages emit a canonical URL, corresponding `zh-CN` and `en-US`
alternate URLs, an `x-default` entry, and localized Open Graph and Twitter
metadata. Social metadata uses a public Farming image and must not reference
local, private, or draft-only assets.
