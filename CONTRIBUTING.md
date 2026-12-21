# Contributing

> Chinese version: [CONTRIBUTING.zh_cn.md](./CONTRIBUTING.zh_cn.md)

Thanks for helping improve Farming.

## Development Setup

```bash
npm install
npm start
```

Source startup restores the pinned Browser runtime after each frontend build.
On first preparation, install the Rust toolchain pinned in
`backend/data/agent-browser-source.json`; the native build also needs network
access. To reuse verified native build outputs, set
`FARMING_AGENT_BROWSER_ARTIFACTS` to their artifact root. Subsequent starts reuse
the verified cache under `node_modules/.cache/farming/agent-browser`.

After pulling changes, run the following command to sync missing or outdated
dependencies, stop all Farming processes owned by the current user, and build
and start a fresh local Server. If dependency sync fails, the command exits
before stopping any processes.

```bash
npm restart
```

For trusted local development only:

```bash
npm run start:no-auth
```

## Before Opening A Pull Request

Run the checks that match the change:

```bash
npm test
npm run typecheck
npm run lint
```

For browser-facing changes, also run:

```bash
npm run test:e2e:playwright
```

Please also exercise the changed flow in the real product UI. For visible or interaction changes, include a screenshot or short video in the pull request whenever practical.

For product screenshot or documentation changes:

```bash
npm run docs:product:screenshots
```

## Refactoring

Refactoring preserves behavior, exact ownership, and bounded failure/recovery
unless a separately scoped product change requires otherwise. Each slice keeps
one production path and removes its superseded implementation. Review the total
complexity and state ownership, not just the size of the extracted file; do not
weaken behavioral tests to accommodate a move. Physical splits should follow an
existing component or pure-function boundary without adding mutable state.

## Documentation

Update the canonical document for the affected reader:

- product entry point: `README.md` and `README.zh_cn.md`
- user documentation: mirrored Chinese and English pages under `docs-site/`
- repository documentation index: `docs/README.md` and `docs/README.zh_cn.md`
- product landing pages: `docs/products/*/README.md`
- durable architecture and verification: `docs/development/`
- Agent engineering rules: `AGENTS.md` and `AGENTS.zh_cn.md`

Do not add implementation details to a README unless they are required to
understand the product, install it, or choose the next document.

Do not add public chat transcripts or temporary debugging notes to the repository.

## Release Hygiene

Do not commit release binaries, private hosts, personal machine paths, tokens, real `.env` files, or screenshots that expose private data.

Product screenshots should use example hostnames, anonymous paths, or the Farming repository itself when the visible content is suitable for public documentation.
