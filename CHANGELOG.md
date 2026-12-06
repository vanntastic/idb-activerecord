# Changelog

## [2.2.1](https://github.com/vanntastic/idb-activerecord/compare/v2.2.0...v2.2.1) (2026-12-06)


### Bug Fixes

* align ERD model scaffolding with runtime schema shapes ([#36](https://github.com/vanntastic/idb-activerecord/issues/36)) ([cdbbb5b](https://github.com/vanntastic/idb-activerecord/commit/cdbbb5b7652ee60f153568e3b3bb24be8e21698d))

## [2.2.0](https://github.com/vanntastic/idb-activerecord/compare/v2.1.0...v2.2.0) (2026-12-05)


### Features

* agent-ready persistence, Turso cloud sync, DX & CLI/ERD tooling ([97498d9](https://github.com/vanntastic/idb-activerecord/commit/97498d9c4e26aa5418fe561fc941453bd464c3d0))
* Phase 1 (P0) agent-ready persistence & Turso cloud sync blockers ([c95929f](https://github.com/vanntastic/idb-activerecord/commit/c95929feb4443b532189cfa6c58f4871ab711083))
* Phase 2 (P1) agentic DX, zero-config defaults, live queries, Turso hardening & docs ([a118a14](https://github.com/vanntastic/idb-activerecord/commit/a118a146ef74680dadeee11e9ea48d2d42eda377))
* Phase 3 (P2) CLI SQLite DDL exporter, bidirectional ERD tooling & docs ([312284a](https://github.com/vanntastic/idb-activerecord/commit/312284aae3c2a173c88d64ad40a28c2de0c23699))


### Bug Fixes

* address copilot review correctness findings ([2f0b922](https://github.com/vanntastic/idb-activerecord/commit/2f0b92241eb85a1e8cb63f1e752954c07a30ef36))
* build CJS artifacts in test setup so tests pass on clean checkouts ([094c9ed](https://github.com/vanntastic/idb-activerecord/commit/094c9ed808baff047d78886f9338a2fa45390601))
* **ci:** use GITHUB_TOKEN for release-please and sync manifest to 2.1.0 ([ada77c3](https://github.com/vanntastic/idb-activerecord/commit/ada77c3921abbc1b01b48b6534ef3476b221d419))
* enforce tenant-safe sync writes and preserve failed pushes ([85c0729](https://github.com/vanntastic/idb-activerecord/commit/85c0729a68ca82c8b6bb156165df6f145841da73))
* **examples:** correct example:turso script name in error message ([11a4283](https://github.com/vanntastic/idb-activerecord/commit/11a4283bcbd4753e0800735ce070cbc4fadc3c38))
* **examples:** ensure clean local execution, multi-user sync preservation, and E2E coverage ([46e64b8](https://github.com/vanntastic/idb-activerecord/commit/46e64b8dc8b02e30b1cdad8241aa9fe91c27f56e))
* preserve sync change tracking and model binding across database reconnects ([dbab9f5](https://github.com/vanntastic/idb-activerecord/commit/dbab9f51ef1a3c0df5087dc04c15f5cd3f3bbb07))
* replace regex in basePath and error sanitization to prevent polynomial ReDoS ([9f8eca7](https://github.com/vanntastic/idb-activerecord/commit/9f8eca713059f72d45029259bb7916e239eec831))
* resolve CodeQL regex ReDoS in test mock and stack trace exposure in SyncServer ([dd5c549](https://github.com/vanntastic/idb-activerecord/commit/dd5c54980520ed063629080308219aa428e05e27))
* use monotonic server commit sequences for sync pulls ([6f2f6f1](https://github.com/vanntastic/idb-activerecord/commit/6f2f6f13bcc83568d06cfac317358632b5adc846))

## [2.1.0](https://github.com/vanntastic/idb-activerecord/compare/v2.0.0...v2.1.0) (2026-08-22)


### Features

* add string-based relationship references to avoid circular import issues ([48e1f62](https://github.com/vanntastic/idb-activerecord/commit/48e1f62))


### Documentation

* add relationship examples to USAGE.md and example.ts demonstrating string-based model references ([364690c](https://github.com/vanntastic/idb-activerecord/commit/364690c))

## [2.0.0](https://github.com/vanntastic/idb-activerecord/compare/v1.3.0...v2.0.0) (2026-06-13)


### ⚠ BREAKING CHANGES

* sync protocol now uses string-based UUIDs instead of auto-incrementing integers for primary keys. Update sync server route handlers and DELETE endpoint URL patterns to handle string IDs. Remove autoIncrement from sync meta columns.
* id property changed from number to string (UUID format). All records now use string-based UUIDs instead of auto-incrementing integers. Update any code that depends on numeric ID behavior.
* id property changed from number to string (UUID format). All records now use string-based UUIDs instead of auto-incrementing integers. Update any code that depends on numeric ID behavior.

### Features

* add global setup configuration for Playwright e2e tests ([c382ef2](https://github.com/vanntastic/idb-activerecord/commit/c382ef265210dd74927984c8c7ac1c2f30c2f3f8))
* migrate from auto-increment numeric IDs to UUID-based IDs ([1505818](https://github.com/vanntastic/idb-activerecord/commit/150581813b5d384eae7c7bc9b5eac5c25bfd01b3))
* migrate from auto-increment numeric IDs to UUID-based IDs ([e5b820b](https://github.com/vanntastic/idb-activerecord/commit/e5b820bb38890e5ef75a8b070407c7ed0d2e9a57))
* migrate sync engine from auto-increment numeric IDs to UUID-based IDs ([6f1a157](https://github.com/vanntastic/idb-activerecord/commit/6f1a157da2f8b168e37bb6e75684d67c33abf98f))


### Bug Fixes

* update examples to handle UUID-based IDs instead of numeric IDs ([f46243f](https://github.com/vanntastic/idb-activerecord/commit/f46243f7e7e64808f887e580c314d42d3545e82b))

## [1.3.0](https://github.com/vanntastic/idb-activerecord/compare/v1.2.4...v1.3.0) (2026-06-05)


### Features

* add Rails-style property accessors for relationships ([9dca9e1](https://github.com/vanntastic/idb-activerecord/commit/9dca9e1d0d0cdb271e86b99f63ac872949e7d895))
* add Rails-style property accessors for relationships ([37660d8](https://github.com/vanntastic/idb-activerecord/commit/37660d8a34acc2f0cd78e880e0a5b2fc96d1aa40))

## [1.2.4](https://github.com/vanntastic/idb-activerecord/compare/v1.2.3...v1.2.4) (2026-05-31)


### Bug Fixes

* allow /schema/{table} endpoints and add HTTP mode table name validation tests ([a2fd2c4](https://github.com/vanntastic/idb-activerecord/commit/a2fd2c41c5dc7fd0f3f0c477642dcce854267925))

## [1.2.3](https://github.com/vanntastic/idb-activerecord/compare/v1.2.2...v1.2.3) (2026-05-31)


### Bug Fixes

* add HTTP mode table name validation tests for the codeql security issue ([a6f3bbf](https://github.com/vanntastic/idb-activerecord/commit/a6f3bbfc315b74b5169b054e9948982159fe946a))

## [1.2.2](https://github.com/vanntastic/idb-activerecord/compare/v1.2.1...v1.2.2) (2026-05-31)


### Bug Fixes

* simplify release workflow and update CDN links to use semver range ([c0ee7ca](https://github.com/vanntastic/idb-activerecord/commit/c0ee7ca90ba3af21bee5a044709aeddebe308143))

## [1.2.1](https://github.com/vanntastic/idb-activerecord/compare/v1.2.0...v1.2.1) (2026-05-27)


### Documentation

* update CDN version reference to 1.2.0 ([9296d12](https://github.com/vanntastic/idb-activerecord/commit/9296d128216897f6238394525fa777ffe18ab347))

## [1.2.0](https://github.com/vanntastic/idb-activerecord/compare/v1.1.0...v1.2.0) (2026-05-26)


### Features

* extract adapters into separate imports - release-as: minor ([1a199c0](https://github.com/vanntastic/idb-activerecord/commit/1a199c00b74e6d966b4a9418e58a3c477ee4a75f))

## [1.1.0](https://github.com/vanntastic/idb-activerecord/compare/v1.0.2...v1.1.0) (2026-05-24)


### Features

* add automatic sync with debouncing and periodic polling ([13b5261](https://github.com/vanntastic/idb-activerecord/commit/13b5261d70bbde4c5a75dae4f9611aace6c3c681))
* add client-side schema derivation for automatic remote table creation ([08c1127](https://github.com/vanntastic/idb-activerecord/commit/08c112716167bb543c5d43e97fe73bf974f1d125))
* add HTTP mode to TursoAdapter for client-side usage via proxy server ([947ce11](https://github.com/vanntastic/idb-activerecord/commit/947ce11c4d2d1d7d3f735ee5020052b210d83e40))
* add multi-model sync support with Notes and Labels in rest-sync example ([3e994d4](https://github.com/vanntastic/idb-activerecord/commit/3e994d432b35a51cc2439aa587c6c03685fdca1f))
* add multi-user syncing algorithm ([6a7532c](https://github.com/vanntastic/idb-activerecord/commit/6a7532c26e0dfc5b86e92b98c27b31ad212f7914))
* add security reminder to AGENTS.md about never committing secrets ([c9fe0d2](https://github.com/vanntastic/idb-activerecord/commit/c9fe0d24e148d366ef44890629174dab9ab853f8))
* add sync adapter API with REST adapter implementation ([1aeb571](https://github.com/vanntastic/idb-activerecord/commit/1aeb5717efc33da511d7fcd889ae8e182fc292ed))
* add SyncServer module for ready-to-use HTTP server with sync adapters ([f7fd853](https://github.com/vanntastic/idb-activerecord/commit/f7fd8533404e550d5bd8f3611c688fea3326d6b0))
* add table option to push operations for explicit table targeting ([c365c3b](https://github.com/vanntastic/idb-activerecord/commit/c365c3bad30fc64b7dc47b22e3ff0b15cc58050a))
* add Turso sync example demonstrating TursoAdapter with real libSQL database ([93684a4](https://github.com/vanntastic/idb-activerecord/commit/93684a43b75c6c835ac10018b1e062953ff57cf0))
* add TursoAdapter for direct SQLite/libSQL database sync ([1fa5759](https://github.com/vanntastic/idb-activerecord/commit/1fa575986be08a78bedbe83217ed4cbe3a8c2175))
* add user-scoped sync filtering and model instance hydration ([93f2214](https://github.com/vanntastic/idb-activerecord/commit/93f22140947877aaac0af891db9b7015e87891ab))
* defer auto-sync to idle callback to avoid blocking UI rendering ([27fff55](https://github.com/vanntastic/idb-activerecord/commit/27fff5573f475a17bcfca99692fd6b61536f604e))
* enhance schema endpoint to alter existing tables and add missing columns ([4b3a79f](https://github.com/vanntastic/idb-activerecord/commit/4b3a79f1b55e9b0af926589b5655acee43f23b6f))
* move libsql client shimming into TursoAdapter for cleaner API ([b792ef6](https://github.com/vanntastic/idb-activerecord/commit/b792ef63e81c54ec4d0517942b7842c6291445e4))
* replace mock REST API with real SQLite-backed server in rest-sync example ([fb4e3e0](https://github.com/vanntastic/idb-activerecord/commit/fb4e3e02da98d49863e785d54550095134ee6fed))
* simplify multi-user sync API and auto-manage database version ([6a12140](https://github.com/vanntastic/idb-activerecord/commit/6a12140e3a8165041aed02bcb8845601b7135bf5))


### Bug Fixes

* filter tasks by current user in rest-sync example ([13d7a60](https://github.com/vanntastic/idb-activerecord/commit/13d7a6051991567b60f6a259d78035085f73fe50))
* force version 2 on fresh databases to trigger onupgradeneeded during connect ([04a13ab](https://github.com/vanntastic/idb-activerecord/commit/04a13ab3a36698fad264c50a2447b40d92bd13ad))
