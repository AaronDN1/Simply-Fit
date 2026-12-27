// Fails if supabase/migrations is missing, empty, or has gaps in the NNNN_ sequence.
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "supabase", "migrations");
const files = readdirSync(dir).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();

if (files.length === 0) {
  console.error("No versioned migrations found in supabase/migrations.");
  process.exit(1);
}

const numbers = files.map((name) => Number(name.slice(0, 4)));
const expected = numbers[numbers.length - 1];
const missing = [];
for (let n = 1; n <= expected; n++) {
  if (!numbers.includes(n)) missing.push(String(n).padStart(4, "0"));
}

if (missing.length) {
  console.error(`Migration sequence gap before ${String(expected).padStart(4, "0")}: missing ${missing.join(", ")}`);
  process.exit(1);
}

console.log(`Migrations OK: 0001–${String(expected).padStart(4, "0")} (${files.length} files)`);