import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, rmSync } from 'node:fs'
import { backup } from './backup.js'

beforeEach(() => rmSync('backups', { recursive: true, force: true }))

test('backs up a project', () => {
  assert.equal(backup('notes'), 'backups/notes.tgz')
  assert.ok(existsSync('backups/notes.tgz'))
})

test('backs up a project whose name has a space', () => {
  assert.equal(backup('Q3 Report'), 'backups/Q3 Report.tgz')
  assert.ok(existsSync('backups/Q3 Report.tgz'))
})
