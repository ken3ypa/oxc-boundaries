import assert from 'node:assert/strict'
import test from 'node:test'
import { compileFilePattern, matchGlob } from '../src/glob.mjs'

test('compileFilePattern extracts positional captures', () => {
  const pattern = compileFilePattern('src/features/*/**', ['feature'])
  assert.deepEqual(pattern.match('src/features/billing/index.ts'), {
    feature: 'billing',
  })
  assert.deepEqual(pattern.match('src/features/billing/nested/page.tsx'), {
    feature: 'billing',
  })
  assert.equal(pattern.match('src/shared/utils.ts'), null)
})

test('compileFilePattern supports brace expansion and extensions', () => {
  const domain = compileFilePattern('src/components/{jobs,billing}/**')
  assert.deepEqual(domain.match('src/components/jobs/card.tsx'), {})
  assert.deepEqual(domain.match('src/components/billing/invoice.ts'), {})
  assert.equal(domain.match('src/components/ui/button.tsx'), null)

  const topLevel = compileFilePattern('src/components/*.{ts,tsx}')
  assert.deepEqual(topLevel.match('src/components/header.tsx'), {})
  assert.equal(topLevel.match('src/components/ui/button.tsx'), null)
})

test('matchGlob handles wildcards and scoped package patterns', () => {
  assert.equal(matchGlob('*', 'anything'), true)
  assert.equal(matchGlob('*-page', 'worker-page'), true)
  assert.equal(matchGlob('*-page', 'worker-component'), false)
  assert.equal(matchGlob('@inertiajs/*', '@inertiajs/react'), true)
  assert.equal(matchGlob('@inertiajs/*', 'react'), false)
})
