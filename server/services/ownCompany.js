const HINTS = [
  ['к10', 'K10'],
  ['кабельн', 'KS'],
  ['ультим', 'ULTIMA']
];

export async function resolveOwnCompanyId(db, entityName) {
  const s = String(entityName || '').toLowerCase();
  const code = HINTS.find(([k]) => s.includes(k))?.[1];
  if (!code) return null;
  const { rows } = await db.query('SELECT id FROM own_companies WHERE code = $1 LIMIT 1', [code]);
  return rows[0]?.id ?? null;
}
