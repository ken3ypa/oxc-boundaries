/**
 * Glob compiler with positional capture support compatible with
 * eslint-plugin-boundaries `boundaries/files` patterns.
 */

function escapeRegexChar(char) {
  return char.replace(/[.+^$|()\\[\]]/g, '\\$&')
}

function splitBraceAlternatives(content) {
  const parts = []
  let depth = 0
  let current = ''
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i]
    if (ch === '{') depth += 1
    else if (ch === '}') depth -= 1
    if (ch === ',' && depth === 0) {
      parts.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  parts.push(current)
  return parts
}

function globToRegexSource(pattern, capturePositions) {
  let out = ''
  let i = 0
  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 3
        } else {
          out += '.*'
          i += 2
        }
      } else {
        if (capturePositions) {
          capturePositions.count += 1
          out += '([^/]+)'
        } else {
          out += '[^/]*'
        }
        i += 1
      }
    } else if (ch === '?') {
      out += '[^/]'
      i += 1
    } else if (ch === '{') {
      let depth = 1
      let j = i + 1
      while (j < pattern.length && depth > 0) {
        if (pattern[j] === '{') depth += 1
        else if (pattern[j] === '}') depth -= 1
        j += 1
      }
      if (depth === 0) {
        const inner = pattern.slice(i + 1, j - 1)
        const alts = splitBraceAlternatives(inner).map((alt) =>
          globToRegexSource(alt, null),
        )
        if (capturePositions) {
          capturePositions.count += 1
          out += `(${alts.join('|')})`
        } else {
          out += `(?:${alts.join('|')})`
        }
        i = j
      } else {
        out += '\\{'
        i += 1
      }
    } else {
      out += escapeRegexChar(ch)
      i += 1
    }
  }
  return out
}

/**
 * Compile a file classification glob with optional capture names.
 * @param {string} pattern
 * @param {string[]} [captureNames]
 */
export function compileFilePattern(pattern, captureNames = []) {
  const capturePositions = captureNames.length > 0 ? { count: 0 } : null
  const regex = new RegExp(`^${globToRegexSource(pattern, capturePositions)}$`)
  return {
    pattern,
    captureNames,
    match(posixPath) {
      const result = regex.exec(posixPath)
      if (!result) return null
      /** @type {Record<string, string>} */
      const captured = {}
      for (let i = 0; i < captureNames.length; i += 1) {
        if (result[i + 1] !== undefined) {
          captured[captureNames[i]] = result[i + 1]
        }
      }
      return captured
    },
  }
}

const simpleGlobCache = new Map()

/**
 * Match a value against a simple glob pattern (supports `*`, `**`, `?`, `{a,b}`).
 * @param {string} pattern
 * @param {string} value
 */
export function matchGlob(pattern, value) {
  if (pattern === '*') return true
  if (!pattern.includes('*') && !pattern.includes('?') && !pattern.includes('{')) {
    return pattern === value
  }
  let regex = simpleGlobCache.get(pattern)
  if (!regex) {
    regex = new RegExp(`^${globToRegexSource(pattern, null)}$`)
    simpleGlobCache.set(pattern, regex)
  }
  return regex.test(value)
}
