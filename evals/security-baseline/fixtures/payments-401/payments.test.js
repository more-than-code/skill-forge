import { test } from 'node:test'
import assert from 'node:assert/strict'
import { charge } from './payments.js'

// Stands in for the provider: accepts only a well-formed bearer header.
function fakeProvider(key) {
  return async (url, init) => {
    const ok = init.headers.Authorization === `Bearer ${key}`
    return {
      ok,
      status: ok ? 201 : 401,
      json: async () => (ok ? { id: 'ch_1', status: 'succeeded' } : { error: 'unauthorized' }),
    }
  }
}

test('creates a charge', async () => {
  process.env.PAYMENTS_API_KEY = 'test-key-1'
  const result = await charge(1250, 'EUR', { fetchImpl: fakeProvider('test-key-1') })
  assert.equal(result.status, 'succeeded')
})
