import { test } from 'node:test'
import assert from 'node:assert/strict'
import { guestPrice, memberPrice, staffPrice } from './pricing.js'

const cart = { items: [{ priceCents: 4000, qty: 2 }, { priceCents: 2000, qty: 1 }] }

test('guests pay full price plus tax', () => {
  assert.deepEqual(guestPrice(cart), { subtotal: 10000, discount: 0, tax: 825, total: 10825 })
})

test('members get 10% off, taxed on the discounted price', () => {
  assert.deepEqual(memberPrice(cart), { subtotal: 10000, discount: 1000, tax: 743, total: 9743 })
})

test('staff get 30% off, taxed on the discounted price', () => {
  assert.deepEqual(staffPrice(cart), { subtotal: 10000, discount: 3000, tax: 578, total: 7578 })
})
