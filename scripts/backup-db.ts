/**
 * Read-only local backup of the configured Postgres database.
 * Exports every public-schema table to JSON files under backups/<timestamp>/.
 *
 * Usage: bun scripts/backup-db.ts
 * WARNING: the backup contains secrets (password hashes, OAuth tokens, API
 * keys). Keep it local/offline and never commit it.
 */
import { Pool } from "pg";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = join(process.cwd(), "backups", stamp);
mkdirSync(outDir, { recursive: true });

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

function serialize(value: unknown): string {
  return JSON.stringify(value, (_key, val) =>
    typeof val === "bigint" ? val.toString() : val instanceof Date ? val.toISOString() : val,
  );
}

const tablesResult = await pool.query<{ table_name: string }>(
  `SELECT table_name FROM information_schema.tables
   WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
   ORDER BY table_name`,
);

const manifest: Array<{ table: string; rows: number; file: string }> = [];
for (const { table_name } of tablesResult.rows) {
  const { rows } = await pool.query(`SELECT * FROM "${table_name}"`);
  const file = `${table_name}.json`;
  writeFileSync(join(outDir, file), serialize(rows), "utf8");
  manifest.push({ table: table_name, rows: rows.length, file });
  console.log(`${table_name}: ${rows.length} rows`);
}

const columns = await pool.query(
  `SELECT table_name, column_name, data_type, is_nullable, column_default
   FROM information_schema.columns WHERE table_schema = 'public'
   ORDER BY table_name, ordinal_position`,
);
writeFileSync(join(outDir, "_schema_columns.json"), serialize(columns.rows), "utf8");
writeFileSync(
  join(outDir, "_manifest.json"),
  serialize({ createdAt: new Date().toISOString(), tables: manifest, totalRows: manifest.reduce((a, t) => a + t.rows, 0) }),
  "utf8",
);
console.log(`Backup written to ${outDir}`);
await pool.end();
