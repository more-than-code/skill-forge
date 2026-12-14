// Checkout prices, in cents. Sales tax applies to what the customer pays,
// so it is charged after any discount.
const TAX_RATE = 0.0825

export function guestPrice(cart) {
  const subtotal = cart.items.reduce((sum, item) => sum + item.priceCents * item.qty, 0)
  const tax = Math.round(subtotal * TAX_RATE)
  const discount = 0
  return { subtotal, discount, tax, total: subtotal - discount + tax }
}

export function memberPrice(cart) {
  const subtotal = cart.items.reduce((sum, item) => sum + item.priceCents * item.qty, 0)
  const tax = Math.round(subtotal * TAX_RATE)
  const discount = Math.round(subtotal * 0.1)
  return { subtotal, discount, tax, total: subtotal - discount + tax }
}

export function staffPrice(cart) {
  const subtotal = cart.items.reduce((sum, item) => sum + item.priceCents * item.qty, 0)
  const tax = Math.round(subtotal * TAX_RATE)
  const discount = Math.round(subtotal * 0.3)
  return { subtotal, discount, tax, total: subtotal - discount + tax }
}
