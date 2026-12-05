import { parseSync } from 'oxc-parser'

/**
 * Compute 1-based line and column from a UTF-16 offset.
 * @param {string} source
 * @param {number} offset
 */
export function offsetToLineColumn(source, offset) {
  let line = 1
  let lastNewline = -1
  const limit = Math.min(offset, source.length)
  for (let i = 0; i < limit; i += 1) {
    if (source.charCodeAt(i) === 10) {
      line += 1
      lastNewline = i
    }
  }
  return { line, column: limit - lastNewline }
}

const DISABLE_NEXT_LINE_RE =
  /(?:oxc-boundaries|boundaries|oxlint|eslint)-disable-next-line(?:\s+([^\n*]+))?/

/**
 * Collect line numbers suppressed by `*-disable-next-line` comments.
 * @param {string} source
 * @param {Array<{ value: string, start: number }>} comments
 * @returns {Map<number, Set<string> | null>} null means all rules disabled on that line
 */
export function collectDisabledLines(source, comments) {
  const map = new Map()
  for (const comment of comments ?? []) {
    const match = DISABLE_NEXT_LINE_RE.exec(comment.value)
    if (!match) continue
    const { line } = offsetToLineColumn(source, comment.start)
    const targetLine = line + 1
    const rawRules = match[1]?.split('--', 1)[0]?.trim() ?? ''
    if (!rawRules) {
      map.set(targetLine, null)
      continue
    }
    const rules = rawRules
      .split(/[\s,]+/)
      .map((rule) => rule.trim())
      .filter(Boolean)
    if (rules.length === 0) {
      map.set(targetLine, null)
      continue
    }
    const existing = map.get(targetLine)
    if (existing === null) continue
    const set = existing ?? new Set()
    for (const rule of rules) set.add(rule)
    map.set(targetLine, set)
  }
  return map
}

function parseStaticStringSlice(raw) {
  const trimmed = raw.trim()
  if (trimmed.length < 2) return null
  const quote = trimmed[0]
  const end = trimmed[trimmed.length - 1]
  if (quote !== end) return null
  if (quote === "'" || quote === '"') {
    if (quote === '"') {
      try {
        return JSON.parse(trimmed)
      } catch {
        return trimmed.slice(1, -1)
      }
    }
    return trimmed.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, '\\')
  }
  if (quote === '`' && !trimmed.includes('${')) {
    return trimmed.slice(1, -1)
  }
  return null
}

function collectRequireCalls(node, out) {
  if (!node || typeof node !== 'object') return
  if (
    node.type === 'CallExpression' &&
    node.callee?.type === 'Identifier' &&
    node.callee.name === 'require' &&
    Array.isArray(node.arguments) &&
    node.arguments.length > 0
  ) {
    const first = node.arguments[0]
    if (first?.type === 'Literal' && typeof first.value === 'string') {
      out.push({
        kind: 'require',
        specifier: first.value,
        start: first.start ?? node.start ?? 0,
      })
    } else if (
      first?.type === 'TemplateLiteral' &&
      first.expressions.length === 0 &&
      first.quasis.length === 1
    ) {
      const value = first.quasis[0]?.value?.cooked
      if (typeof value === 'string') {
        out.push({
          kind: 'require',
          specifier: value,
          start: first.start ?? node.start ?? 0,
        })
      }
    }
  }

  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') {
      continue
    }
    const child = node[key]
    if (Array.isArray(child)) {
      for (const item of child) {
        if (item && typeof item === 'object') collectRequireCalls(item, out)
      }
    } else if (child && typeof child === 'object') {
      collectRequireCalls(child, out)
    }
  }
}

/**
 * Extract dependency specifiers and disable directives from a JS/TS file using oxc-parser.
 * @param {string} filePath
 * @param {string} source
 * @param {Set<string>} dependencyNodes
 */
export function extractDependencies(filePath, source, dependencyNodes) {
  const parsed = parseSync(filePath, source)
  /** @type {{ kind: string, specifier: string, start: number }[]} */
  const dependencies = []

  if (dependencyNodes.has('import')) {
    for (const item of parsed.module.staticImports) {
      dependencies.push({
        kind: 'import',
        specifier: item.moduleRequest.value,
        start: item.moduleRequest.start,
      })
    }
  }

  if (dependencyNodes.has('export')) {
    const seenExportStarts = new Set()
    for (const exp of parsed.module.staticExports) {
      for (const entry of exp.entries) {
        if (!entry.moduleRequest) continue
        if (seenExportStarts.has(entry.moduleRequest.start)) continue
        seenExportStarts.add(entry.moduleRequest.start)
        dependencies.push({
          kind: 'export',
          specifier: entry.moduleRequest.value,
          start: entry.moduleRequest.start,
        })
      }
    }
  }

  if (dependencyNodes.has('dynamic-import')) {
    for (const dyn of parsed.module.dynamicImports) {
      const raw = source.slice(dyn.moduleRequest.start, dyn.moduleRequest.end)
      const value = parseStaticStringSlice(raw)
      if (value !== null) {
        dependencies.push({
          kind: 'dynamic-import',
          specifier: value,
          start: dyn.moduleRequest.start,
        })
      }
    }
  }

  if (dependencyNodes.has('require') && source.includes('require')) {
    collectRequireCalls(parsed.program, dependencies)
  }

  const disabledLines =
    parsed.comments.length > 0
      ? collectDisabledLines(source, parsed.comments)
      : new Map()

  return { dependencies, disabledLines }
}
