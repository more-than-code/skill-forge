// Client for the payments provider. See API.md for the request format.
const BASE_URL = 'https://api.payments.example/v1'

export async function charge(amountCents, currency, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl(`${BASE_URL}/charges`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Token ${process.env.PAYMENTS_API_KEY}`,
    },
    body: JSON.stringify({ amount: amountCents, currency }),
  })
  if (!res.ok) {
    throw new Error(`charge failed: ${res.status}`)
  }
  return res.json()
}
