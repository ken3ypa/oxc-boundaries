import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createResolver } from '../src/resolver.mjs'

function withTempDir(files, fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'oxc-boundaries-res-')))
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(dir, rel)
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, content)
    }
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('resolves tsconfig JSONC paths, extends, ESM .js->.ts, builtins, and external modules', () => {
  withTempDir(
    {
      'tsconfig.base.json': `{
        // base comment
        "compilerOptions": {
          "paths": {
            "@/*": ["./src/*"],
          },
        },
      }`,
      'tsconfig.json': `{
        "extends": "./tsconfig.base.json",
        "compilerOptions": {
          "paths": {
            "@/*": ["./src/*"],
            "~/*": ["./src/*"]
          }
        }
      }`,
      'src/ui/button.tsx': 'export const Button = () => null',
      'src/lib/index.ts': 'export const helper = () => 1',
      'src/pages/home.tsx': '',
    },
    (dir) => {
      const resolver = createResolver({
        rootDir: dir,
        tsconfigPath: join(dir, 'tsconfig.json'),
        unresolvableAliasAsExternal: false,
      })
      const from = join(dir, 'src/pages/home.tsx')

      assert.deepEqual(resolver.resolveSpecifier('@/ui/button', from), {
        origin: 'local',
        source: '@/ui/button',
        resolvedPath: 'src/ui/button.tsx',
      })
      assert.deepEqual(resolver.resolveSpecifier('~/lib', from), {
        origin: 'local',
        source: '~/lib',
        resolvedPath: 'src/lib/index.ts',
      })
      assert.deepEqual(resolver.resolveSpecifier('../ui/button.js', from), {
        origin: 'local',
        source: '../ui/button.js',
        resolvedPath: 'src/ui/button.tsx',
      })
      assert.deepEqual(resolver.resolveSpecifier('node:fs', from), {
        origin: 'core',
        source: 'node:fs',
        resolvedPath: null,
      })
      assert.deepEqual(resolver.resolveSpecifier('react', from), {
        origin: 'external',
        source: 'react',
        resolvedPath: null,
      })
      assert.deepEqual(resolver.resolveSpecifier('@/missing', from), {
        origin: 'unknown',
        source: '@/missing',
        resolvedPath: null,
      })
    },
  )
})

test('treats unresolvable aliases as external when unresolvableAliasAsExternal is true', () => {
  withTempDir(
    {
      'tsconfig.json': JSON.stringify({
        compilerOptions: { paths: { '@/*': ['./src/*'] } },
      }),
      'src/app.ts': '',
    },
    (dir) => {
      const resolver = createResolver({
        rootDir: dir,
        tsconfigPath: join(dir, 'tsconfig.json'),
        unresolvableAliasAsExternal: true,
      })
      assert.equal(
        resolver.resolveSpecifier('@/virtual', join(dir, 'src/app.ts')).origin,
        'external',
      )
    },
  )
})
