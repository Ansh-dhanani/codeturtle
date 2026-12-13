import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { readFileSync } from "node:fs";

const sql = readFileSync("prisma/migrations/20261206000000_add_email_preferences/migration.sql", "utf8");
const statements = sql.split(";").map((s) => s.trim()).filter(Boolean);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
for (const statement of statements) {
  await prisma.$executeRawUnsafe(statement);
  console.log("ok:", statement.split("\n")[0].slice(0, 80));
}
const cols = await prisma.$queryRawUnsafe<Array<{ column_name: string }>>(
  `SELECT column_name FROM information_schema.columns WHERE table_name = 'user' AND column_name LIKE 'email%'`,
);
console.log("email columns:", cols.map((c) => c.column_name).join(", "));
await prisma.$disconnect();
await pool.end();
