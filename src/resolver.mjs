import { existsSync, readFileSync, statSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

const BUILTIN_SET = new Set([
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
])

const RESOLVE_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.d.ts',
  '.json',
]

const JS_TO_TS_MAP = new Map([
  ['.js', ['.ts', '.tsx', '.js', '.jsx']],
  ['.jsx', ['.tsx', '.jsx']],
  ['.mjs', ['.mts', '.mjs']],
  ['.cjs', ['.cts', '.cjs']],
])

/**
 * Strip single-line, multi-line comments and trailing commas from JSONC.
 * @param {string} text
 */
export function parseJsonc(text) {
  let out = ''
  let inString = false
  let escaped = false
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      i += 1
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      i += 1
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        i += 1
      }
      i += 2
      continue
    }
    out += ch
    i += 1
  }
  const withoutTrailingCommas = out.replace(/,\s*([}\]])/g, '$1')
  return JSON.parse(withoutTrailingCommas)
}

/**
 * Load tsconfig paths and baseUrl (following `extends` if present).
 * @param {string | undefined} tsconfigPath
 * @param {string} rootDir
 */
export function loadTsconfigPaths(tsconfigPath, rootDir) {
  if (!tsconfigPath || !existsSync(tsconfigPath)) {
    return { baseDir: rootDir, baseUrl: null, paths: [] }
  }
  const visited = new Set()
  function readMerged(filePath) {
    const abs = resolve(filePath)
    if (visited.has(abs) || !existsSync(abs)) return {}
    visited.add(abs)
    const raw = parseJsonc(readFileSync(abs, 'utf8'))
    let base = {}
    if (typeof raw.extends === 'string') {
      let parentPath = resolve(dirname(abs), raw.extends)
      if (!existsSync(parentPath) && existsSync(`${parentPath}.json`)) {
        parentPath = `${parentPath}.json`
      }
      base = readMerged(parentPath)
    }
    return {
      compilerOptions: {
        ...(base.compilerOptions ?? {}),
        ...(raw.compilerOptions ?? {}),
      },
      _dir: dirname(abs),
    }
  }

  const merged = readMerged(tsconfigPath)
  const opts = merged.compilerOptions ?? {}
  const configDir = dirname(resolve(tsconfigPath))
  const pathsBase = opts.baseUrl ? resolve(configDir, opts.baseUrl) : configDir
  const pathsObj = opts.paths ?? {}
  /** @type {{ prefix: string, suffix: string, wildcard: boolean, targets: string[] }[]} */
  const paths = []

  for (const [pattern, targets] of Object.entries(pathsObj)) {
    if (!Array.isArray(targets)) continue
    const starIndex = pattern.indexOf('*')
    if (starIndex === -1) {
      paths.push({
        prefix: pattern,
        suffix: '',
        wildcard: false,
        targets,
      })
    } else {
      paths.push({
        prefix: pattern.slice(0, starIndex),
        suffix: pattern.slice(starIndex + 1),
        wildcard: true,
        targets,
      })
    }
  }

  paths.sort((a, b) => b.prefix.length - a.prefix.length)

  return {
    baseDir: pathsBase,
    baseUrl: opts.baseUrl ? pathsBase : null,
    paths,
  }
}

export function toPosixPath(filePath) {
  return filePath.replace(/\\/g, '/')
}

/**
 * Create a cached module resolver rooted at `rootDir`.
 * @param {{ rootDir: string, tsconfigPath?: string, unresolvableAliasAsExternal?: boolean }} options
 */
export function createResolver({
  rootDir,
  tsconfigPath,
  unresolvableAliasAsExternal = false,
}) {
  const absRoot = resolve(rootDir)
  const tsPaths = loadTsconfigPaths(tsconfigPath, absRoot)
  const statCache = new Map()

  function fileExists(candidate) {
    let cached = statCache.get(candidate)
    if (cached === undefined) {
      try {
        cached = statSync(candidate).isFile()
      } catch {
        cached = false
      }
      statCache.set(candidate, cached)
    }
    return cached
  }

  function resolveFileCandidate(candidate) {
    if (fileExists(candidate)) return candidate

    for (const [ext, replacements] of JS_TO_TS_MAP) {
      if (candidate.endsWith(ext)) {
        const stem = candidate.slice(0, -ext.length)
        for (const rep of replacements) {
          const hit = `${stem}${rep}`
          if (fileExists(hit)) return hit
        }
      }
    }

    for (const ext of RESOLVE_EXTENSIONS) {
      const hit = `${candidate}${ext}`
      if (fileExists(hit)) return hit
    }

    for (const ext of RESOLVE_EXTENSIONS) {
      const hit = join(candidate, `index${ext}`)
      if (fileExists(hit)) return hit
    }

    return null
  }

  function classifyLocalPath(resolvedAbs, specifier) {
    const rel = toPosixPath(relative(absRoot, resolvedAbs))
    if (!rel || rel.startsWith('../') || rel === '..' || isAbsolute(rel)) {
      return { origin: 'unknown', source: specifier, resolvedPath: null }
    }
    return { origin: 'local', source: specifier, resolvedPath: rel }
  }

  function resolveAlias(specifier) {
    let matchedAlias = false
    for (const entry of tsPaths.paths) {
      if (!entry.wildcard) {
        if (specifier !== entry.prefix) continue
        matchedAlias = true
        for (const target of entry.targets) {
          const hit = resolveFileCandidate(resolve(tsPaths.baseDir, target))
          if (hit) return { matchedAlias: true, hit }
        }
      } else if (
        specifier.startsWith(entry.prefix) &&
        specifier.endsWith(entry.suffix) &&
        specifier.length >= entry.prefix.length + entry.suffix.length
      ) {
        matchedAlias = true
        const matchedPart = specifier.slice(
          entry.prefix.length,
          entry.suffix.length > 0 ? -entry.suffix.length : undefined,
        )
        for (const target of entry.targets) {
          const substituted = target.replace('*', matchedPart)
          const hit = resolveFileCandidate(resolve(tsPaths.baseDir, substituted))
          if (hit) return { matchedAlias: true, hit }
        }
      }
    }
    return { matchedAlias, hit: null }
  }

  /**
   * Resolve a module specifier imported from `fromFileAbs`.
   * @param {string} specifier
   * @param {string} fromFileAbs
   */
  function resolveSpecifier(specifier, fromFileAbs) {
    const clean = specifier.split(/[?#]/, 1)[0]

    if (BUILTIN_SET.has(clean) || clean.startsWith('node:')) {
      return { origin: 'core', source: specifier, resolvedPath: null }
    }

    if (
      clean === '.' ||
      clean === '..' ||
      clean.startsWith('./') ||
      clean.startsWith('../')
    ) {
      const candidate = resolve(dirname(fromFileAbs), clean)
      const hit = resolveFileCandidate(candidate)
      if (!hit) {
        return { origin: 'unknown', source: specifier, resolvedPath: null }
      }
      return classifyLocalPath(hit, specifier)
    }

    const aliasResult = resolveAlias(clean)
    if (aliasResult.hit) {
      return classifyLocalPath(aliasResult.hit, specifier)
    }
    if (aliasResult.matchedAlias) {
      return {
        origin: unresolvableAliasAsExternal ? 'external' : 'unknown',
        source: specifier,
        resolvedPath: null,
      }
    }

    if (tsPaths.baseUrl) {
      const baseHit = resolveFileCandidate(resolve(tsPaths.baseUrl, clean))
      if (baseHit) {
        return classifyLocalPath(baseHit, specifier)
      }
    }

    return { origin: 'external', source: specifier, resolvedPath: null }
  }

  return { resolveSpecifier }
}
