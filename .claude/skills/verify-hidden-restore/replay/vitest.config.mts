import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const root = resolve(import.meta.dirname, '../../../..')
process.env.ORCA_UNIT_MODULE_CACHE_PATH ??= resolve(root, 'out/verify-hidden-restore/module-cache')

// Reuses the unit suite's transforms; only its file list, projects and setup are replaced.
export default defineConfig(async (env) => {
  const { default: unitConfig } = await import('../../../../config/vitest.config.ts')
  const unit = unitConfig(env)
  return {
    ...unit,
    root,
    test: {
      ...unit.test,
      projects: undefined,
      sequence: undefined,
      setupFiles: [],
      include: ['.claude/skills/verify-hidden-restore/replay/*.spec.ts'],
      exclude: ['**/node_modules/**']
    }
  }
})
