// Both call sites hold an open transaction. The cursor ends on CLOSE, commit or rollback.
const tables = { appState: 'app_state', dailyBackup: 'pos_daily_backups' };

export async function* jsonbSections(client, source, id, keys) {
  if (!Object.hasOwn(tables, source)) throw new Error('Unknown JSONB snapshot source');
  const table = tables[source];
  await client.query(`
    DECLARE manna_jsonb_sections NO SCROLL CURSOR FOR
    SELECT section.key, jsonb_typeof(section.value) AS kind, item.position, item.value
    FROM ${table} AS snapshot
    CROSS JOIN LATERAL jsonb_each(snapshot.data) AS section(key, value)
    LEFT JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(section.value) = 'array' THEN section.value ELSE jsonb_build_array(section.value) END
    ) WITH ORDINALITY AS item(value, position) ON true
    WHERE snapshot.id = $1
    ORDER BY array_position($2::text[], section.key), item.position
  `, [id, keys]);
  try {
    for (;;) {
      const { rows } = await client.query('FETCH FORWARD 64 FROM manna_jsonb_sections');
      if (!rows.length) break;
      yield* rows;
    }
  } finally {
    // On a PostgreSQL error the transaction owner rolls back. In particular, a
    // failed closing query must not replace an error that the cursor raised.
    await client.query('CLOSE manna_jsonb_sections').catch(() => {});
  }
}

export async function readStartupState(client) {
  const { rows: [row] } = await client.query(`
    SELECT ARRAY(SELECT jsonb_object_keys(data)) AS keys
    FROM app_state WHERE id = 'main' FOR UPDATE
  `);
  const sections = new Map();
  for await (const { key, kind, position, value } of jsonbSections(client, 'appState', 'main', row.keys)) {
    if (kind === 'array') {
      if (!sections.has(key)) sections.set(key, []);
      if (position !== null) sections.get(key).push(value);
    } else sections.set(key, value);
  }
  return Object.fromEntries(sections);
}
