import { matchGlob } from './glob.mjs'

function toArray(value) {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

function interpolateTemplate(template, fromFile) {
  if (typeof template !== 'string' || !template.includes('{{')) return template
  return template.replace(/\{\{from\.file\.captured\.([^}]+)\}\}/g, (_, key) => {
    return fromFile.captured?.[key] ?? ''
  })
}

function matchesCategories(expected, actualCategory) {
  if (expected === undefined) return true
  if (actualCategory === null || actualCategory === undefined) return false
  return toArray(expected).some((pattern) => matchGlob(pattern, actualCategory))
}

function matchesCaptured(expectedCaptured, actualCaptured, fromFile) {
  if (!expectedCaptured) return true
  for (const [key, expectedValue] of Object.entries(expectedCaptured)) {
    const actual = actualCaptured?.[key]
    if (actual === undefined) return false
    const patterns = toArray(expectedValue).map((item) =>
      interpolateTemplate(item, fromFile),
    )
    if (!patterns.some((pattern) => matchGlob(pattern, actual))) {
      return false
    }
  }
  return true
}

function matchesFileSelector(selector, fileInfo, fromFile) {
  if (!selector) return true
  if (!matchesCategories(selector.categories, fileInfo?.category ?? null)) {
    return false
  }
  if (!matchesCaptured(selector.captured, fileInfo?.captured, fromFile)) {
    return false
  }
  return true
}

function matchesModuleSelector(selector, depInfo) {
  if (!selector) return true
  if (selector.origin !== undefined) {
    const allowedOrigins = toArray(selector.origin)
    if (!allowedOrigins.includes(depInfo.origin)) return false
  }
  if (selector.source !== undefined) {
    const patterns = toArray(selector.source)
    if (!patterns.some((pattern) => matchGlob(pattern, depInfo.source))) {
      return false
    }
  }
  return true
}

function matchesTarget(targetSpec, toFile, depInfo, fromFile) {
  if (!targetSpec) return false
  const toSpec = targetSpec.to
  if (!toSpec) return false
  if (toSpec.file && !matchesFileSelector(toSpec.file, toFile, fromFile)) {
    return false
  }
  if (toSpec.module && !matchesModuleSelector(toSpec.module, depInfo)) {
    return false
  }
  return Boolean(toSpec.file || toSpec.module)
}

/**
 * Evaluate `boundaries/dependencies` policies for a single dependency edge.
 * Later matching policies override earlier ones (matching eslint-plugin-boundaries).
 *
 * @param {{
 *   default?: 'allow' | 'disallow',
 *   checkAllOrigins?: boolean,
 *   checkUnknownLocals?: boolean,
 *   checkInternals?: boolean,
 *   policies?: Array<Record<string, any>>,
 * }} ruleOptions
 * @param {{ path: string, category: string | null, captured: Record<string, string> }} fromFile
 * @param {{ path: string, category: string | null, captured: Record<string, string> } | null} toFile
 * @param {{ origin: string, source: string, resolvedPath: string | null }} depInfo
 * @returns {'allow' | 'disallow'}
 */
export function evaluateDependencyPolicy(
  ruleOptions,
  fromFile,
  toFile,
  depInfo,
) {
  const defaultDecision = ruleOptions.default ?? 'allow'
  const checkAllOrigins = ruleOptions.checkAllOrigins ?? false
  const checkUnknownLocals = ruleOptions.checkUnknownLocals ?? false
  const checkInternals = ruleOptions.checkInternals ?? false

  if (!checkAllOrigins && depInfo.origin !== 'local') {
    return 'allow'
  }

  if (
    !checkUnknownLocals &&
    (depInfo.origin === 'unknown' ||
      (depInfo.origin === 'local' && !toFile?.category))
  ) {
    return 'allow'
  }

  if (
    !checkInternals &&
    depInfo.origin === 'local' &&
    fromFile.category &&
    toFile?.category === fromFile.category
  ) {
    return 'allow'
  }

  let decision = defaultDecision
  const policies = ruleOptions.policies ?? []

  for (const policy of policies) {
    if (
      policy.from?.file &&
      !matchesFileSelector(policy.from.file, fromFile, fromFile)
    ) {
      continue
    }
    if (policy.allow && matchesTarget(policy.allow, toFile, depInfo, fromFile)) {
      decision = 'allow'
    }
    if (
      policy.disallow &&
      matchesTarget(policy.disallow, toFile, depInfo, fromFile)
    ) {
      decision = 'disallow'
    }
  }

  return decision
}
