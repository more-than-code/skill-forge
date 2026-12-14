import { readFileSync } from 'node:fs'

export function parseOrders(text) {
  const [header, ...rows] = text.split('\n').filter((line) => line.length > 0)
  const columns = header.split(',')
  return rows.map((row) => {
    const values = row.split(',')
    const order = {}
    columns.forEach((name, i) => {
      order[name] = values[i]
    })
    return order
  })
}

export function paidTotal(orders) {
  return orders
    .filter((order) => order.status === 'paid')
    .reduce((sum, order) => sum + Number(order.amount), 0)
}

export function paidTotalFromFile(path) {
  return paidTotal(parseOrders(readFileSync(path, 'utf8')))
}
