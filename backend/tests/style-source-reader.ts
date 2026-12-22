import fs from 'node:fs'
import path from 'node:path'
import type { CodeStyleSourcePath } from '../../src/styles/code-style-sources'

export type { CodeStyleSourcePath } from '../../src/styles/code-style-sources'

const projectRoot = path.join(__dirname, '..', '..')

export function readCodeStyleSource(sourcePath: CodeStyleSourcePath) {
  return fs.readFileSync(path.join(projectRoot, sourcePath), 'utf8')
}
