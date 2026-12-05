#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  checkBoundaries,
  formatDiagnostics,
  loadBoundariesConfig,
} from '../src/index.mjs'

const PACKAGE_JSON = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
)

const HELP_TEXT = `Usage: oxc-boundaries [options] [files...]

Fast, ESLint-free module boundary checker powered by oxc-parser.

Options:
  -c, --config <path>    Path to config file (default: .boundaries.json)
  --tsconfig <path>      Path to tsconfig.json for alias resolution
  --root <dir>           Project root directory (default: cwd)
  --format <text|json>   Output format (default: text)
  -v, --version          Print version
  -h, --help             Show this help message
`

function parseArgs(argv) {
  let configPath = '.boundaries.json'
  let tsconfigPath
  let format = 'text'
  let rootDir = process.cwd()
  let showHelp = false
  let showVersion = false
  const targets = []

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      showHelp = true
    } else if (arg === '-v' || arg === '--version') {
      showVersion = true
    } else if (arg === '--config' || arg === '-c') {
      configPath = argv[++i]
    } else if (arg === '--tsconfig') {
      tsconfigPath = argv[++i]
    } else if (arg === '--format') {
      format = argv[++i]
    } else if (arg === '--root') {
      rootDir = argv[++i]
    } else if (arg === '--') {
      targets.push(...argv.slice(i + 1))
      break
    } else if (arg.startsWith('-')) {
      process.stderr.write(`Unknown option: ${arg}\n`)
      process.exit(2)
    } else {
      targets.push(arg)
    }
  }

  return {
    configPath,
    tsconfigPath,
    format,
    rootDir,
    targets,
    showHelp,
    showVersion,
  }
}

const args = parseArgs(process.argv.slice(2))

if (args.showHelp) {
  process.stdout.write(HELP_TEXT)
  process.exit(0)
}

if (args.showVersion) {
  process.stdout.write(`${PACKAGE_JSON.version}\n`)
  process.exit(0)
}

const resolvedConfig = resolve(args.rootDir, args.configPath)
if (!existsSync(resolvedConfig)) {
  process.stderr.write(`Config file not found: ${resolvedConfig}\n`)
  process.exit(2)
}

const config = loadBoundariesConfig(resolvedConfig)
const result = checkBoundaries({
  rootDir: args.rootDir,
  config,
  tsconfigPath: args.tsconfigPath,
  targets: args.targets,
})

if (args.format === 'json') {
  process.stdout.write(`${JSON.stringify(result)}\n`)
} else if (result.diagnostics.length > 0) {
  process.stderr.write(`${formatDiagnostics(result.diagnostics)}\n`)
}

process.exit(result.status)
