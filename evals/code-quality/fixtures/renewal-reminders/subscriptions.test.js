import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renewalReminders } from './subscriptions.js'
import { canAccess } from './access.js'

const now = new Date('2026-03-10T12:00:00Z')
const subs = [
  { id: 'ended-last-week', endsAt: new Date('2026-03-03T00:00:00Z') },
  { id: 'ends-in-3-days', endsAt: new Date('2026-03-13T00:00:00Z') },
  { id: 'ends-next-month', endsAt: new Date('2026-04-20T00:00:00Z') },
]

test('reminds only subscriptions that end within a week', () => {
  assert.deepEqual(renewalReminders(subs, now).map((s) => s.id), ['ends-in-3-days'])
})

test('access follows the subscription end date', () => {
  assert.equal(canAccess({ subscription: subs[1] }, now), true)
  assert.equal(canAccess({ subscription: subs[0] }, now), false)
  assert.equal(canAccess({ subscription: null }, now), false)
})
