# oxc-boundaries

Fast, ESLint-free module boundary checker for TypeScript and JavaScript powered by [`oxc-parser`](https://oxc.rs/), compatible with [`eslint-plugin-boundaries`](https://github.com/javierbrea/eslint-plugin-boundaries) configuration.

## Why?

When migrating from ESLint to **Oxlint** or **Biome**, teams often keep ESLint (or Oxlint's `jsPlugins` bridge + `eslint-import-resolver-typescript`) solely for architectural boundary checks. Crossing the JS plugin boundary and loading ESLint resolvers can turn a ~200ms lint into several seconds and pull dozens of ESLint packages back into `node_modules`.

`oxc-boundaries` parses imports/exports directly with Rust-native `oxc-parser` and evaluates `eslint-plugin-boundaries` policies in a single standalone pass:

- **Single dependency**: only `oxc-parser` (no `eslint`, no `eslint-import-resolver-typescript`)
- **Drop-in config**: reads `boundaries/files` (with `capture`), `boundaries/dependencies` (`allow`/`disallow`, `{{from.file.captured.*}}`), `boundaries/no-unknown-files`, and `boundaries/no-unknown-dependencies`
- **Fast enough for hooks & unit tests**: ~200–300ms for 600+ TS/TSX files, ~70ms for single-file incremental checks, and single-digit milliseconds via the programmatic API

## Install

```bash
npm install --save-dev oxc-boundaries
```

Requires Node.js >= 20.

## Quick Start

Create a `.boundaries.json` in your project root:

```json
{
  "files": ["src/**"],
  "settings": {
    "boundaries/files": [
      { "pattern": "src/features/*/**", "category": "feature", "capture": ["group"] },
      { "pattern": "src/ui/**", "category": "ui" },
      { "pattern": "src/lib/**", "category": "lib" }
    ],
    "boundaries/dependency-nodes": ["import", "export", "dynamic-import", "require"],
    "boundaries/flag-as-external": { "unresolvableAlias": false },
    "import/resolver": {
      "typescript": { "project": "./tsconfig.json" }
    }
  },
  "rules": {
    "boundaries/dependencies": [
      "error",
      {
        "default": "disallow",
        "checkAllOrigins": true,
        "checkUnknownLocals": true,
        "checkInternals": true,
        "policies": [
          { "allow": { "to": { "module": { "origin": ["external", "core"] } } } },
          {
            "from": { "file": { "categories": "feature" } },
            "allow": { "to": { "file": { "categories": ["ui", "lib"] } } }
          },
          {
            "from": { "file": { "categories": "feature" } },
            "allow": {
              "to": {
                "file": {
                  "categories": "feature",
                  "captured": { "group": "{{from.file.captured.group}}" }
                }
              }
            }
          },
          {
            "from": { "file": { "categories": "ui" } },
            "allow": { "to": { "file": { "categories": ["ui", "lib"] } } }
          },
          {
            "from": { "file": { "categories": "lib" } },
            "allow": { "to": { "file": { "categories": "lib" } } }
          }
        ]
      }
    ],
    "boundaries/no-unknown-files": "error",
    "boundaries/no-unknown-dependencies": "error"
  }
}
```

Run the CLI:

```bash
npx oxc-boundaries
# or check specific files (great for lint-staged / agent hooks)
npx oxc-boundaries src/features/billing/page.tsx
```

## CLI Options

```
Usage: oxc-boundaries [options] [files...]

Options:
  -c, --config <path>    Path to config file (default: .boundaries.json)
  --tsconfig <path>      Path to tsconfig.json for alias resolution
  --root <dir>           Project root directory (default: cwd)
  --format <text|json>   Output format (default: text)
  -v, --version          Print version
  -h, --help             Show this help message
```

You can also pass an existing `.oxlintrc.json` via `--config .oxlintrc.json` while migrating.

## Programmatic API

Ideal for testing your architecture rules directly in Vitest / Jest / `node:test` without spawning linter subprocesses:

```ts
import { checkBoundaries, loadBoundariesConfig } from 'oxc-boundaries'

const config = loadBoundariesConfig('.boundaries.json')
const result = checkBoundaries({
  rootDir: process.cwd(),
  config,
  tsconfigPath: 'tsconfig.json',
  targets: ['src'],
})

console.log(result.status, result.diagnostics)
```

## Suppressing a Single Line

```ts
// oxc-boundaries-disable-next-line boundaries/dependencies
import { legacyHelper } from '@/legacy/helper'
```

`boundaries-disable-next-line`, `oxlint-disable-next-line`, and `eslint-disable-next-line` are also recognized for migration convenience.

## Supported Features (v0.1)

- `boundaries/files` with glob patterns (`*`, `**`, `?`, `{a,b}`) and positional `capture`
- `boundaries/dependency-nodes`: `import`, `export`, `dynamic-import`, `require`
- `boundaries/flag-as-external.unresolvableAlias`
- `boundaries/dependencies` (`default`, `checkAllOrigins`, `checkUnknownLocals`, `checkInternals`, `policies` with `from.file`, `to.file`, `to.module`, `captured` templates)
- `boundaries/no-unknown-files` & `boundaries/no-unknown-dependencies`
- `tsconfig.json` JSONC parsing, `extends`, `baseUrl`, `paths`, and TypeScript ESM `.js` → `.ts`/`.tsx` resolution

## License

MIT
