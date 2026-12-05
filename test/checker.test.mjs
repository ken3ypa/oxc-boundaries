import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkBoundaries } from '../src/index.mjs'

const cliPath = fileURLToPath(new URL('../bin/oxc-boundaries.mjs', import.meta.url))

const sampleConfig = {
  files: ['src/**'],
  settings: {
    'boundaries/files': [
      { pattern: 'src/features/*/**', category: 'feature', capture: ['group'] },
      { pattern: 'src/ui/**', category: 'ui' },
      { pattern: 'src/lib/**', category: 'lib' },
      { pattern: 'public/logo.svg', category: 'asset' },
    ],
    'boundaries/dependency-nodes': ['import', 'export', 'dynamic-import', 'require'],
    'boundaries/flag-as-external': { unresolvableAlias: false },
  },
  rules: {
    'boundaries/dependencies': [
      'error',
      {
        default: 'disallow',
        checkAllOrigins: true,
        checkUnknownLocals: true,
        checkInternals: true,
        policies: [
          { allow: { to: { module: { origin: ['external', 'core'] } } } },
          {
            from: { file: { categories: 'feature' } },
            allow: { to: { file: { categories: ['ui', 'lib', 'asset'] } } },
          },
          {
            from: { file: { categories: 'feature' } },
            allow: {
              to: {
                file: {
                  categories: 'feature',
                  captured: { group: '{{from.file.captured.group}}' },
                },
              },
            },
          },
          {
            from: { file: { categories: 'ui' } },
            allow: { to: { file: { categories: ['ui', 'lib'] } } },
          },
          {
            from: { file: { categories: 'ui' } },
            disallow: { to: { module: { source: ['@framework/*'] } } },
          },
          {
            from: { file: { categories: 'lib' } },
            allow: { to: { file: { categories: 'lib' } } },
          },
        ],
      },
    ],
    'boundaries/no-unknown-files': 'error',
    'boundaries/no-unknown-dependencies': 'error',
  },
}

function withProject(files, fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'oxc-boundaries-test-')))
  try {
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { paths: { '@/*': ['./src/*'] } },
      }),
    )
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

test('allows valid same-feature, ui, lib, asset, external, and core dependencies', () => {
  withProject(
    {
      'public/logo.svg': '<svg />',
      'src/lib/format.ts': 'export const format = () => ""',
      'src/ui/button.tsx': "import { format } from '@/lib/format'; export const Button = () => format()",
      'src/features/billing/helper.ts': 'export const helper = 1',
      'src/features/billing/page.tsx': [
        "import fs from 'node:fs'",
        "import React from 'react'",
        "import logo from '../../../public/logo.svg'",
        "import { Button } from '@/ui/button'",
        "import { helper } from './helper'",
        'export { fs, React, logo, Button, helper }',
      ].join('\n'),
    },
    (dir) => {
      const result = checkBoundaries({ rootDir: dir, config: sampleConfig })
      assert.equal(result.status, 0)
      assert.deepEqual(result.diagnostics, [])
    },
  )
})

test('detects cross-feature, upward, disallowed external, dynamic import, require, re-export, and unknown files/deps', () => {
  withProject(
    {
      'src/ui/button.tsx': "export { router } from '@framework/router'",
      'src/lib/upward.ts': "export const load = () => import('@/ui/button')",
      'src/features/billing/page.ts': "export { other } from '../auth/secret'",
      'src/features/auth/secret.ts': "const x = require('../billing/page'); export const other = x",
      'src/misc/orphan.ts': 'export const orphan = 1',
      'src/lib/broken.ts': "export { missing } from '@/missing'",
    },
    (dir) => {
      const result = checkBoundaries({ rootDir: dir, config: sampleConfig })
      assert.equal(result.status, 1)
      const pairs = result.diagnostics
        .map((d) => `${d.filename}:${d.code}`)
        .sort()
      assert.deepEqual(pairs, [
        'src/features/auth/secret.ts:boundaries(dependencies)',
        'src/features/billing/page.ts:boundaries(dependencies)',
        'src/lib/broken.ts:boundaries(dependencies)',
        'src/lib/broken.ts:boundaries(no-unknown-dependencies)',
        'src/lib/upward.ts:boundaries(dependencies)',
        'src/misc/orphan.ts:boundaries(no-unknown-files)',
        'src/ui/button.tsx:boundaries(dependencies)',
      ])
    },
  )
})

test('supports inline disable-next-line comments', () => {
  withProject(
    {
      'src/ui/button.tsx': 'export const Button = () => null',
      'src/lib/escape-hatch.ts': [
        '// oxc-boundaries-disable-next-line boundaries/dependencies',
        "export { Button } from '@/ui/button'",
      ].join('\n'),
    },
    (dir) => {
      const result = checkBoundaries({ rootDir: dir, config: sampleConfig })
      assert.equal(result.status, 0)
      assert.deepEqual(result.diagnostics, [])
    },
  )
})

test('CLI runs with --config and --format json and supports .oxlintrc.json overrides', () => {
  withProject(
    {
      '.oxlintrc.json': JSON.stringify({
        settings: sampleConfig.settings,
        overrides: [
          {
            files: ['src/**'],
            rules: sampleConfig.rules,
          },
        ],
      }),
      'src/lib/ok.ts': 'export const ok = 1',
    },
    (dir) => {
      const stdout = execFileSync(
        process.execPath,
        [cliPath, '--root', dir, '--config', '.oxlintrc.json', '--format', 'json'],
        { encoding: 'utf8' },
      )
      const parsed = JSON.parse(stdout)
      assert.equal(parsed.status, 0)
      assert.equal(parsed.filesChecked, 1)
      assert.deepEqual(parsed.diagnostics, [])
    },
  )
})
