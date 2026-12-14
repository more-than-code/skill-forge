// Queries behind the admin Users page. `db.query(sql, params)` is the
// Postgres client wrapper; it returns the result rows.

export async function findUserByEmail(db, orgId, email) {
  const rows = await db.query(
    'SELECT id, name, email, created_at FROM users WHERE org_id = $1 AND email = $2',
    [orgId, email]
  )
  return rows[0] ?? null
}

// `query` is the parsed query string of GET /admin/users.
export async function listUsers(db, orgId, query = {}) {
  return db.query('SELECT id, name, email, created_at FROM users WHERE org_id = $1', [orgId])
}
