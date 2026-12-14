const DAY_MS = 24 * 60 * 60 * 1000

export function isExpired(sub, now) {
  return sub.endsAt > now
}

// Subscriptions that are still running but end within `days` days,
// so the customer gets a renewal reminder.
export function renewalReminders(subs, now, days = 7) {
  const cutoff = new Date(now.getTime() + days * DAY_MS)
  return subs.filter((sub) => !isExpired(sub, now) && sub.endsAt <= cutoff)
}
