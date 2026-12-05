# AGENTS.md

Guidelines for AI agents working in this repository.

## Project Overview

`idb-activerecord` is a TypeScript library that provides an ActiveRecord-style ORM for the browser's IndexedDB API, with Turso (libSQL) cloud sync, SSR/Node storage adapters, agent-facing diagnostics, a zero-dependency CLI, and bidirectional ERD tooling. It is published on npm and distributed via CDN (jsDelivr).

## Stack

- **Language**: TypeScript 5.x (strict mode)
- **Runtime target**: Browser (ES2020, DOM lib); SSR/Node supported via `TursoStorageAdapter` / `SQLiteAdapter`
- **Module format**: ESM (`"type": "module"`) with CJS fallbacks under `dist/cjs/`
- **Build tool**: `tsc` for ESM + type declarations, `esbuild` for CDN bundles and CJS artifacts
- **Test framework**: Vitest 4.x with jsdom environment; Playwright for browser E2E
- **Package manager**: npm

## Repository Structure

```
src/                    # Source files (TypeScript)
  index.ts              # Public API re-exports
  activerecord.ts       # Base ActiveRecord class (CRUD, callbacks, validation, relationships, soft delete, sync hooks)
  database.ts           # Database connection, model registration, sync stores, backfillSync
  query-builder.ts      # Chainable query builder (auto-filters _deletedAt records, pagination cursors)
  migration.ts          # Migration and TableBuilder classes
  types.ts              # Shared TypeScript interfaces (ModelConfig, ValidationRule)
  sync-adapter.ts       # SyncAdapter interface, BaseAdapter, conflict resolution
  sync-engine.ts        # Multi-user SyncEngine: change tracking, merge, tombstones
  sync-server.ts        # SyncServer: standalone dev HTTP sync server
  server.ts             # createSyncHandler: web-standard sync handler (Next.js, Astro, Hono, Node)
  storage-adapter.ts    # StorageAdapter interface for SSR/direct backend execution
  schema-export.ts      # Schema → SQLite/Turso DDL and JSON export
  erd.ts                # Bidirectional ERD: generate, Mermaid/PlantUML export, model scaffolding
  cli.ts                # `idb-activerecord` CLI entry (export-schema, erd generate/generate-models)
  agent.ts              # Agent-facing APIs: AgentContext, whyIsntThisWorking, generateCodeFor, explain*
  react.ts              # useLiveQuery React hook (SSR-safe)
  adapters/
    sqlite-adapter.ts           # SQLiteAdapter for node:sqlite
    turso-adapter.ts            # TursoAdapter (direct client or HTTP mode)
    turso-storage-adapter.ts    # TursoStorageAdapter for SSR/Node execution

tests/                  # Unit tests (Vitest, jsdom; 29 files / 278 tests)
  mocks/indexeddb.ts    # Mock IDBDatabase/IDBTransaction for tests

tests-e2e/              # Playwright browser tests driven off the examples
  global-setup.ts       # Builds dist/ before the e2e suite runs
  *.spec.ts             # basic-crud, cdn-bundle, sqlite-sync, turso-sync, multi-device-sync

scripts/
  build-cdn.js          # esbuild: dist/idb-activerecord[.min].js
  build-cjs.js          # esbuild: dist/cjs/*.cjs require() fallbacks

examples/
  index.html            # Landing page linking to all examples
  server.js             # Static file server (port 8080)
  run-all.js            # Runs both static + sync API servers in parallel
  basic-crud/           # Simple CRUD demo
  sqlite-sync/          # Multi-user sync demo with node:sqlite API (port 3001)
  turso-sync/           # Same demo backed by Turso via SyncServer proxy (port 3002, needs .env)
  multi-device-sync/    # Backend-free multi-device reconciliation demo (in-memory CloudAdapter)

docs/                   # VitePress documentation site (docs:dev / docs:build / docs:preview)
llms.txt                # Machine-readable API docs for LLM agents (shipped in npm "files")

.github/workflows/
  ci.yml                # Unit tests, build, and Playwright e2e on PRs to main
  docs.yml              # VitePress docs build/deploy
  release-please.yml    # Conventional-commits release automation

dist/                   # Compiled output (not committed)
  index.js, *.js        # ESM entry point + subpath modules
  cjs/                  # CJS (*.cjs) fallbacks for require()
  cli.js                # `idb-activerecord` bin
  idb-activerecord.js   # IIFE bundle for CDN
  idb-activerecord.min.js # Minified IIFE bundle for CDN
```

## Build

```bash
npm run build          # tsc + esbuild CDN bundles + CJS fallbacks
npm run build:types    # tsc only (ESM + type declarations)
npm run build:cdn      # esbuild only (IIFE bundles)
npm run build:cjs      # esbuild only (dist/cjs/*.cjs for require())
```

Output goes to `dist/`. All imports within `src/` must use `.js` extensions (required for browser ESM).

## Testing

```bash
npm test               # vitest in watch mode
npm test -- --run      # single run (used in CI)
npm run test:coverage  # with v8 coverage report
npm run test:e2e       # Playwright browser tests (spins up example servers via webServer config)
```

Tests run in a jsdom environment. IndexedDB is not available in jsdom, so tests are isolated:
- **CRUD / queries** are tested against a mock IDBDatabase in `tests/mocks/indexeddb.ts`
- **Validation, callbacks, relationships, migrations** are tested by calling methods directly without a real IDB connection
- **Node-only paths** (CLI, server, adapters) use `// @vitest-environment node`

E2E tests live in `tests-e2e/` and drive the real examples in Chromium. Playwright's `webServer` config starts the static server (8080), sqlite-sync API (3001), and turso-sync proxy (3002, `TURSO_DATABASE_URL` falling back to `file:/tmp/turso-e2e.db` — no cloud credentials needed).

When adding new features, add corresponding unit tests. Do not delete or weaken existing tests.

## Code Conventions

- All source files live in `src/`, compiled to `dist/`
- All imports between source files **must** include `.js` extensions (e.g. `import { QueryBuilder } from './query-builder.js'`)
- TypeScript strict mode is enabled — no implicit `any`, no skipped null checks
- Static class properties are used for model configuration (`tableName`, `indexes`, `validates`, `beforeCreate`, etc.)
- Instance creation uses `Object.create(this.prototype)` rather than `new this()` to avoid generic TypeScript issues
- Do not add comments or documentation unless explicitly asked
- **Never commit secrets** - API keys, tokens, passwords, or credentials. Use environment variables and `.env.example` templates. The `.gitignore` already excludes `.env` files.
- **Before committing**, run `npx tsc --noEmit --noUnusedLocals --noUnusedParameters` and fix any reported unused variables or parameters. Do not leave unused imports or locals in committed code.

## Commit Messages

All commit messages must follow the [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) specification:

```
<type>[optional scope]: <description>

[optional body]

[optional footer(s)]
```

Common types:
- `feat` — a new feature (**minor version bump**)
- `fix` — a bug fix (**patch version bump**)
- `perf` — performance improvement (**patch version bump**)
- `docs` — documentation changes only (no version bump)
- `test` — adding or updating tests (no version bump)
- `refactor` — code change that neither fixes a bug nor adds a feature (no version bump)
- `chore` — build process, tooling, or dependency updates (no version bump)

Examples:
```
feat: add hasOne relationship method
fix: resolve missing .js extensions in ESM imports
docs: update README with CDN quick start example
test: add unit tests for TableBuilder unique index
chore: add esbuild CDN bundle script
```

Breaking changes must include `!` after the type and a `BREAKING CHANGE:` footer:
```
feat!: rename where() shorthand signature

BREAKING CHANGE: where(field, value) now requires explicit operator as second argument
```

## Adding a New Feature

1. Implement in the appropriate `src/` file
2. Export it from `src/index.ts` if it's part of the public API (and add a subpath export in `package.json` if it's a new entry point — remember the `dist/cjs/` require fallback is generated by `build:cjs`)
3. Add unit tests in `tests/`
4. Update `README.md`, `llms.txt`, and `docs/` if the public API changes — `tests/docs.test.ts` fails if a nav/sidebar link has no matching page
5. Run `npm test -- --run` to confirm all tests pass
6. Run `npm run build` to confirm the build succeeds

## Publishing

Version bumps are automated; npm publish is manual.

1. On every push to `main`, release-please maintains a release PR (`chore(main): release x.y.z`) with the version bump + changelog.
2. Merging that PR tags `vX.Y.Z` and creates the GitHub release.
3. Publishing to npm is then done manually from an up-to-date `main` checkout:

```bash
npm run build          # always runs automatically via prepublishOnly
npm publish
```

`.release-please-manifest.json` is release-please's source of truth for the current version — if a release is ever cut by hand, keep the manifest in sync.

The CDN bundle is automatically available on jsDelivr after publish:
```
https://cdn.jsdelivr.net/npm/idb-activerecord@<version>/dist/idb-activerecord.min.js
```

## CI

GitHub Actions runs `npm test -- --run`, `npm run build`, and `npm run test:e2e` (Playwright) on every PR targeting `main` (`.github/workflows/ci.yml`). `docs.yml` builds the VitePress site, and `release-please.yml` cuts releases from conventional commits.

## Agent-Facing Tooling

This package ships features aimed at AI agents and automated tooling — keep them working and documented:

- **`llms.txt`** — machine-readable API summary; update it whenever the public API changes
- **`idb-activerecord/agent`** — `AgentContext` code snippets, `whyIsntThisWorking` diagnostics, `generateCodeFor`, `explainDatabase`/`explainModel`, `toAgentError`
- **CLI** (`idb-activerecord` bin) — `export-schema`, `erd generate`, `erd generate-models`; must stay zero-dependency and self-documenting via `--help`
- **`idb-activerecord/erd`** — programmatic `generateERD`, `exportToMermaid`, `exportToPlantUML`, `parseMermaid`, `generateModels`
