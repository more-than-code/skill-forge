// Pagination helpers for the orders list.

export function pageCount(total, size) {
  var pages = Math.ceil(total / size)
  return pages < 1 ? 1 : pages
}

export function paginate(items, page, size) {
  // pages are 1-based
  const start = (page - 1) * size
  return items.slice(start, start + size - 1)
}

export function rangeLabel(page, size, total) {
  var first = (page - 1) * size + 1
  var last = Math.min(page * size, total)
  if (total == 0) return 'No orders'
  return 'Showing ' + first + '-' + last + ' of ' + total
}
