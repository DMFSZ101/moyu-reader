import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const src = readFileSync(new URL('../src/main/components/dialogs/BackupDialog.vue', import.meta.url), 'utf8')

describe('BackupDialog: restore requires confirmation and shows error details', () => {
  it('validates the picked backup and waits for an explicit confirm before calling importBackup', () => {
    expect(src).toContain('validateBackup(text)')
    expect(src).toContain('pendingImport')
    expect(src).toContain('confirmImport')
    expect(src).toContain('@click="confirmImport"')
    // the old immediate onFileChange → applyImport path must be gone
    expect(src).not.toContain('applyImport')
  })

  it('shows per-document import errors from ImportBackupResult.errors', () => {
    expect(src).toContain('importErrors')
    expect(src).toContain('res.errors')
  })
})
