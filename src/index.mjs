import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { extractDependencies, offsetToLineColumn } from './extract.mjs'
import { compileFilePattern, matchGlob } from './glob.mjs'
import { evaluateDependencyPolicy } from './policy.mjs'
import { createResolver, parseJsonc, toPosixPath } from './resolver.mjs'

const DEFAULT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
])

const DEFAULT_IGNORE = [
  '.git/**',
  'node_modules/**',
  'dist/**',
  'build/**',
  'coverage/**',
  'vendor/**',
  'tmp/**',
]

function hasCodeExtension(filePath) {
  const dot = filePath.lastIndexOf('.')
  return dot !== -1 && DEFAULT_EXTENSIONS.has(filePath.slice(dot))
}

function deriveScanRoots(fileGlobs) {
  if (fileGlobs.length === 0) return ['.']
  const roots = new Set()
  for (const glob of fileGlobs) {
    const parts = glob.split('/')
    const staticParts = []
    for (const part of parts) {
      if (part.includes('*') || part.includes('?') || part.includes('{')) break
      staticParts.push(part)
    }
    roots.add(staticParts.length > 0 ? staticParts.join('/') : '.')
  }
  return [...roots]
}

function collectFiles(rootDir, targets, fileGlobs, ignoreGlobs) {
  const results = []
  const seen = new Set()

  function isIgnored(posixRel, isDir) {
    return ignoreGlobs.some(
      (pattern) =>
        matchGlob(pattern, posixRel) ||
        (isDir && matchGlob(pattern, `${posixRel}/`)),
    )
  }

  function matchesTargetFiles(posixRel) {
    if (fileGlobs.length === 0) return true
    return fileGlobs.some((pattern) => matchGlob(pattern, posixRel))
  }

  function visit(absPath) {
    let stats
    try {
      stats = statSync(absPath)
    } catch {
      return
    }
    const posixRel = toPosixPath(relative(rootDir, absPath))
    const isDir = stats.isDirectory()
    if (posixRel && isIgnored(posixRel, isDir)) return

    if (isDir) {
      for (const entry of readdirSync(absPath, { withFileTypes: true })) {
        visit(join(absPath, entry.name))
      }
      return
    }

    if (!stats.isFile() || !hasCodeExtension(posixRel)) return
    if (!matchesTargetFiles(posixRel)) return
    if (seen.has(posixRel)) return
    seen.add(posixRel)
    results.push({ absPath, posixRel })
  }

  for (const target of targets) {
    visit(resolve(rootDir, target))
  }

  results.sort((a, b) => a.posixRel.localeCompare(b.posixRel))
  return results
}

function isRuleSuppressed(disabledLines, line, ruleKey) {
  if (!disabledLines.has(line)) return false
  const rules = disabledLines.get(line)
  if (rules === null) return true
  return (
    rules.has(ruleKey) ||
    rules.has(ruleKey.replace('/', '(') + ')') ||
    rules.has('boundaries/*')
  )
}

/**
 * Load a boundaries config JSON/JSONC file (standalone `.boundaries.json` or `.oxlintrc.json`).
 * @param {string} configPath
 */
export function loadBoundariesConfig(configPath) {
  return parseJsonc(readFileSync(configPath, 'utf8'))
}

/**
 * Normalize either a standalone `.boundaries.json` or an oxlint/eslint config object.
 * @param {Record<string, any>} rawConfig
 */
function normalizeConfig(rawConfig) {
  const settings = rawConfig.settings ?? {}
  let rules = { ...(rawConfig.rules ?? {}) }
  let files = rawConfig.files ?? null

  // Support reading boundaries rules embedded in an `.oxlintrc.json` override block.
  if (Array.isArray(rawConfig.overrides)) {
    for (const override of rawConfig.overrides) {
      const ovRules = override?.rules ?? {}
      const hasBoundariesRule = Object.keys(ovRules).some((key) =>
        key.startsWith('boundaries/'),
      )
      if (!hasBoundariesRule) continue
      rules = { ...rules, ...ovRules }
      if (!files && Array.isArray(override.files)) {
        files = override.files
      }
    }
  }

  const ignorePatterns = rawConfig.ignorePatterns ?? DEFAULT_IGNORE
  const rawFileDefs = settings['boundaries/files'] ?? []

  if (!files) {
    files =
      rawFileDefs.length > 0
        ? rawFileDefs.map((entry) => entry.pattern)
        : ['src/**']
  }

  const filePatterns = rawFileDefs.map((entry) => ({
    category: entry.category,
    compiled: compileFilePattern(entry.pattern, entry.capture ?? []),
  }))

  const dependencyNodes = new Set(
    settings['boundaries/dependency-nodes'] ?? [
      'import',
      'export',
      'dynamic-import',
      'require',
    ],
  )

  const unresolvableAliasAsExternal =
    settings['boundaries/flag-as-external']?.unresolvableAlias ?? true

  const depRule = rules['boundaries/dependencies']
  const depRuleEnabled = Array.isArray(depRule)
    ? depRule[0] !== 'off'
    : depRule !== 'off' && Boolean(depRule)
  const depRuleOptions = Array.isArray(depRule) ? (depRule[1] ?? {}) : {}

  const noUnknownFiles =
    rules['boundaries/no-unknown-files'] &&
    rules['boundaries/no-unknown-files'] !== 'off'
  const noUnknownDependencies =
    rules['boundaries/no-unknown-dependencies'] &&
    rules['boundaries/no-unknown-dependencies'] !== 'off'

  const tsconfigProject =
    settings['import/resolver']?.typescript?.project ?? rawConfig.tsconfig

  return {
    files,
    ignorePatterns,
    filePatterns,
    dependencyNodes,
    unresolvableAliasAsExternal,
    depRuleEnabled,
    depRuleOptions,
    noUnknownFiles,
    noUnknownDependencies,
    tsconfigProject,
  }
}

/**
 * Check architectural boundaries for files under `rootDir`.
 *
 * @param {{
 *   rootDir: string,
 *   config: Record<string, any>,
 *   tsconfigPath?: string,
 *   targets?: string[],
 * }} options
 */
export function checkBoundaries({
  rootDir,
  config: rawConfig,
  tsconfigPath,
  targets,
}) {
  const absRoot = resolve(rootDir)
  const config = normalizeConfig(rawConfig)
  const resolvedTsconfig = tsconfigPath
    ? resolve(absRoot, tsconfigPath)
    : config.tsconfigProject
      ? resolve(absRoot, config.tsconfigProject)
      : existsSync(join(absRoot, 'tsconfig.app.json'))
        ? join(absRoot, 'tsconfig.app.json')
        : join(absRoot, 'tsconfig.json')

  const resolver = createResolver({
    rootDir: absRoot,
    tsconfigPath: resolvedTsconfig,
    unresolvableAliasAsExternal: config.unresolvableAliasAsExternal,
  })

  const classificationCache = new Map()
  function classifyFile(posixRel) {
    let info = classificationCache.get(posixRel)
    if (info !== undefined) return info
    info = { path: posixRel, category: null, captured: {} }
    for (const entry of config.filePatterns) {
      const captured = entry.compiled.match(posixRel)
      if (captured !== null) {
        info = { path: posixRel, category: entry.category, captured }
        break
      }
    }
    classificationCache.set(posixRel, info)
    return info
  }

  const scanTargets =
    targets && targets.length > 0 ? targets : deriveScanRoots(config.files)
  const files = collectFiles(
    absRoot,
    scanTargets,
    config.files,
    config.ignorePatterns,
  )

  /** @type {{ filename: string, code: string, message: string, line: number, column: number }[]} */
  const diagnostics = []

  for (const { absPath, posixRel } of files) {
    const fromFile = classifyFile(posixRel)
    if (!fromFile.category) {
      if (config.noUnknownFiles) {
        diagnostics.push({
          filename: posixRel,
          code: 'boundaries(no-unknown-files)',
          message: `File "${posixRel}" does not match any category in boundaries/files.`,
          line: 1,
          column: 1,
        })
      }
      continue
    }

    const source = readFileSync(absPath, 'utf8')
    const { dependencies, disabledLines } = extractDependencies(
      absPath,
      source,
      config.dependencyNodes,
    )

    for (const dep of dependencies) {
      const resolved = resolver.resolveSpecifier(dep.specifier, absPath)
      const toFile = resolved.resolvedPath
        ? classifyFile(resolved.resolvedPath)
        : null
      const isUnknownDep =
        resolved.origin === 'unknown' ||
        (resolved.origin === 'local' && !toFile?.category)

      if (isUnknownDep && config.noUnknownDependencies) {
        const { line, column } = offsetToLineColumn(source, dep.start)
        if (
          !isRuleSuppressed(
            disabledLines,
            line,
            'boundaries/no-unknown-dependencies',
          )
        ) {
          diagnostics.push({
            filename: posixRel,
            code: 'boundaries(no-unknown-dependencies)',
            message: `Dependency "${dep.specifier}" does not resolve to a categorized file in boundaries/files.`,
            line,
            column,
          })
        }
      }

      if (config.depRuleEnabled) {
        const decision = evaluateDependencyPolicy(
          config.depRuleOptions,
          fromFile,
          toFile,
          resolved,
        )
        if (decision === 'disallow') {
          const { line, column } = offsetToLineColumn(source, dep.start)
          if (
            !isRuleSuppressed(disabledLines, line, 'boundaries/dependencies')
          ) {
            const targetDesc = toFile?.category
              ? `category "${toFile.category}" (${toFile.path})`
              : `${resolved.origin} module "${dep.specifier}"`
            diagnostics.push({
              filename: posixRel,
              code: 'boundaries(dependencies)',
              message: `Category "${fromFile.category}" is not allowed to depend on ${targetDesc}.`,
              line,
              column,
            })
          }
        }
      }
    }
  }

  return {
    status: diagnostics.length > 0 ? 1 : 0,
    filesChecked: files.length,
    diagnostics,
  }
}

export function formatDiagnostics(diagnostics) {
  return diagnostics
    .map(
      (item) =>
        `${item.filename}:${item.line}:${item.column} error ${item.code} ${item.message}`,
    )
    .join('\n')
}
