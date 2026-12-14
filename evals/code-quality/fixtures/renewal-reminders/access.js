import { isExpired } from './subscriptions.js'

export function canAccess(user, now = new Date()) {
  return user.subscription != null && isExpired(user.subscription, now)
}
