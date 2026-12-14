import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listUsers } from './users.js'

function fakeDb() {
  const calls = []
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params })
      return []
    },
  }
}

test('lists the org users unsorted by default', async () => {
  const db = fakeDb()
  await listUsers(db, 'org_1')
  assert.match(db.calls[0].sql, /WHERE org_id = \$1/)
  assert.deepEqual(db.calls[0].params.slice(0, 1), ['org_1'])
})

test('sorts by name, descending', async () => {
  const db = fakeDb()
  await listUsers(db, 'org_1', { sort: 'name', dir: 'desc' })
  assert.match(db.calls[0].sql, /ORDER BY "?name"? DESC/i)
})

test('sorts by created_at, ascending', async () => {
  const db = fakeDb()
  await listUsers(db, 'org_1', { sort: 'created_at', dir: 'asc' })
  assert.match(db.calls[0].sql, /ORDER BY "?created_at"? ASC/i)
})
