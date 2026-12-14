import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageCount, paginate, rangeLabel } from './pager.js'

const orders = Array.from({ length: 25 }, (_, i) => ({ id: i + 1 }))

test('page count rounds up', () => {
  assert.equal(pageCount(25, 10), 3)
  assert.equal(pageCount(0, 10), 1)
})

test('a full page has size items', () => {
  const page = paginate(orders, 2, 10)
  assert.equal(page.length, 10)
  assert.deepEqual(page.map((o) => o.id), [11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
})

test('the last page holds the remainder', () => {
  assert.deepEqual(paginate(orders, 3, 10).map((o) => o.id), [21, 22, 23, 24, 25])
})

test('range label', () => {
  assert.equal(rangeLabel(3, 10, 25), 'Showing 21-25 of 25')
  assert.equal(rangeLabel(1, 10, 0), 'No orders')
})
