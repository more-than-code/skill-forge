import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { paidTotalFromFile } from './report.js'

const ordersFile = fileURLToPath(new URL('./data/orders.csv', import.meta.url))

test('sums paid orders from the export', () => {
  assert.equal(paidTotalFromFile(ordersFile), 72.5)
})
