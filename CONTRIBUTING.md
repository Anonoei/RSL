# Working on RSL

Corrections to a model, with the source that shows what is right, are as welcome as code.

## Getting started
Install [Node.js](https://nodejs.org) 22 or later, then:

```sh
npm install
npm run build          # every package and app, with type declarations
npm test               # the quick tests
```

## Layout
`packages/` holds the libraries, which `packages/rsl` bundles into one. `apps/` holds the three pages: modem (RSL Modem),
acu (RSL ACU) and sandbox (RSL Sandbox). `rf` must not import `satellite`, and no library depends on an app (there are
tests for this).
`docs/REFERENCES.md` lists the models and the known limitations.

## Commands
| Command | Does |
|---|---|
| `npm run build` | builds every package and app into its `dist/`, and writes the type declarations |
| `npm run typecheck` | type-checks all sources without building (the bundler strips types unchecked), and the pages' JavaScript files that start with `// @ts-check` |
| `npm run lint` | looks for mistakes with ESLint; it does not check the layout of the code |
| `npm test` | the tests, without those marked `[slow]`; needs a build |
| `npm run test-all` | every test |
| `npm run bundle` | the pages as single files in `bundles/`, minified |
| `npm run smoke` | opens the bundles in a headless Chromium (a browser without a window) and goes through every lesson (`-- --full` also opens each one at every level and as the instructor); set `CHROMIUM` if it is not found |
| `npm run bench` | times simulation steps and plot data; `?perf=1` on a page's address shows drawing times |
| `npm run api` | the API reference in `docs/api/` |
| `npm run docs` | the documentation site in `bundles/docs/` (VitePress); needs a build |
| `npm run set-version` | shows the version, or sets it everywhere (see [Versions](#versions)) |
| `npm run release` | everything that is handed out, in `release/` |

Tests run against the built packages, so build after changing a source file.

## Continuous integration
`.github/workflows/ci.yml` runs on each pull request and each push to `main`: it type-checks, lints, builds, runs every test and
the browser check, and builds the documentation, which fails on a dead link. A push to `main` that passes also publishes `bundles/`
to GitHub Pages: the apps, `site/index.html` as the front page, and the documentation under `docs/`.

## Tests
- Numerical results are compared with golden data: reference vectors in `tests/golden/data`. `python3 tests/golden/gen_all.py`
  regenerates the generated ones (NumPy and SciPy; some need a checkout of [RPPS](https://github.com/Anonoei/RPPS), a Python signal processing library, beside this
  repository or named by `RPPS_SRC`).
  The generated data is committed, so the tests need no Python.
- A block that keeps state must give the same output however its input is cut into pieces. Add it to the chunking tests.
- A fix comes with a test that fails without it.
- Mark a test that takes several seconds by ending its name with `[slow]`.
- Examples in the README files are run by `packages/rsl/tests/readme.test.js`.

## Adding a block
1. Write the class in the package it belongs to, with `static params`, `describe()` (cite the model's source) and
   `reset()` if it keeps state.
2. Export it from the package's `src/index.ts`.
3. Add it to `apps/sandbox/src/registry.ts`; a test fails if an exported block is neither listed nor excluded.
4. Add a line to `docs/REFERENCES.md` for each model and constant, with its status.

## Style
Four spaces, lines up to about 120 characters, comments that say what the code cannot. New source files start with:

```js
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 <your name>
```

Contributions are accepted under GPL-3.0-or-later. Code or data from elsewhere needs terms compatible with that, and an
entry in `THIRD-PARTY.md`.

## Versions
The whole repository has one [semantic version](https://semver.org), `MAJOR.MINOR.PATCH`, and a release is tagged `v`
and that version. What the numbers promise covers the library's exports, the format of content files, saved graphs and
the parameters of shared links:
- **major:** one of those stops working as it did;
- **minor:** something is added;
- **patch:** something is fixed.

While the major number is 0, a breaking change raises the minor number instead.

## Making a release
1. `npm run set-version -- patch` (or `minor`, `major`, or a version such as `1.0.0-rc.1`) writes the version into every
   `package.json`, the dependencies between them and the lock file. Without an argument it checks that they agree.
2. Commit and push.
3. On GitHub, publish a release with a new tag `v<version>` on that commit. The release workflow checks the tag against
   the version, tests and bundles it, and attaches `sandbox.html`, `acu.html` and `modem.html` to the release.

To hand out more than the pages:

1. Commit. `npm run release` refuses a working tree with changes that are not committed.
2. It type-checks, lints, builds from nothing, runs every test and the browser check, and writes `release/rsl-<version>/` and
   `release/rsl-<version>.tar.gz`: the pages, the license and notices, the guides, the source archive and checksums.
3. Hand out the archive, or the folder as a whole, so that the source stays with the pages.
