export interface BoundaryDiagnostic {
  filename: string
  code: string
  message: string
  line: number
  column: number
}

export interface BoundaryCheckResult {
  status: number
  filesChecked: number
  diagnostics: BoundaryDiagnostic[]
}

export interface BoundaryCheckOptions {
  rootDir: string
  config: Record<string, unknown>
  tsconfigPath?: string
  targets?: string[]
}

export function loadBoundariesConfig(
  configPath: string,
): Record<string, unknown>

export function checkBoundaries(
  options: BoundaryCheckOptions,
): BoundaryCheckResult

export function formatDiagnostics(diagnostics: BoundaryDiagnostic[]): string
