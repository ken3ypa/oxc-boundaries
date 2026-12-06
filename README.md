# oxc-boundaries

Fast, ESLint-free module boundary checker for TypeScript and JavaScript powered by [oxc-parser](https://oxc.rs/), compatible with [eslint-plugin-boundaries](https://github.com/javierbrea/eslint-plugin-boundaries) configuration.

When migrating from ESLint to Oxlint or Biome, teams often keep ESLint (or Oxlint's `jsPlugins` bridge and `eslint-import-resolver-typescript`) only for architectural boundary checks. oxc-boundaries parses imports and exports directly with oxc-parser and evaluates boundary policies in a single standalone pass:

- Single dependency: `oxc-parser` only (no ESLint or TypeScript import resolver packages).
- Compatible config: supports `boundaries/files` (with `capture`), `boundaries/dependencies` (allow/disallow policies and `{{from.file.captured.*}}`), `boundaries/no-unknown-files`, `boundaries/no-unknown-dependencies`, `boundaries/dependency-nodes`, `boundaries/flag-as-external`, and `tsconfig.json` `extends` / `baseUrl` / `paths` / ESM `.js` to `.ts`/`.tsx` resolution.
- Fast checks: ~200 to 300ms for 600+ TS/TSX files, ~70ms for single-file checks, and single-digit milliseconds via the programmatic API.

## Install

```bash
npm install --save-dev oxc-boundaries
```

Requires Node.js >= 20.

## Quick start

Create `.boundaries.json` in your project root:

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
# or check specific files (for lint-staged or hooks)
npx oxc-boundaries src/features/billing/page.tsx
```

## CLI options

```text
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

Test architecture rules directly in Vitest, Jest, or `node:test` without spawning subprocesses:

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

## Suppressing a single line

```ts
// oxc-boundaries-disable-next-line boundaries/dependencies
import { legacyHelper } from '@/legacy/helper'
```

`boundaries-disable-next-line`, `oxlint-disable-next-line`, and `eslint-disable-next-line` are also recognized.

## License

MIT
