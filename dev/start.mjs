import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

process.chdir(join(import.meta.dirname, ".."));

// All shell commands run in Linux containers, even on a Windows host.
const clients = {
  mysql:
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --default-character-set=utf8mb4 -uroot quarry_demo',
  mariadb:
    'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --default-character-set=utf8mb4 -uroot quarry_demo',
  postgresql:
    'PGPASSWORD="$POSTGRES_PASSWORD" psql -X -q -h 127.0.0.1 -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
  sqlserver:
    '/opt/mssql-tools18/bin/sqlcmd -b -C -U sa -P "$MSSQL_SA_PASSWORD"',
  mongodb:
    'mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --file /dev/stdin',
};
// Existing demo installations can add just PostgreSQL without restarting or
// seeding any other service. Reject unknown names before starting Docker.
const selected = process.argv.slice(2);
for (const name of selected)
  if (name !== "redis" && !Object.hasOwn(clients, name))
    throw new Error("Unknown demo service: " + name);
const services = selected.map((name) =>
  name === "redis" ? "redis-init" : name,
);
execFileSync("docker", ["compose", "up", "-d", ...services], {
  stdio: "inherit",
});

const exec = ["compose", "exec", "-T"];
const stdio = ["pipe", "inherit", "inherit"];
for (const [db, client] of Object.entries(clients)) {
  if (selected.length && !selected.includes(db)) continue;
  const args = [...exec, db, "sh", "-c", client];
  const ping = db === "mongodb" ? "db.runCommand({ping:1})\n" : "SELECT 1\n";
  for (let attempt = 1; attempt <= 90; attempt++) {
    const result = spawnSync("docker", args, { input: ping });
    if (result.error) throw result.error;
    if (result.status === 0) break;
    if (attempt === 90) {
      throw new Error(`${db} is not ready: ${result.stderr}`);
    }
    await sleep(2000);
  }

  console.log("Seeding", db);
  let input =
    db === "mongodb"
      ? readFileSync("dev/seed-mongo.js", "utf8")
      : execFileSync(process.execPath, ["dev/seed-sql.mjs", db], {
          encoding: "utf8",
        });
  if (db === "sqlserver") {
    input =
      "IF DB_ID('quarry_demo') IS NULL CREATE DATABASE quarry_demo;\nGO\nUSE quarry_demo;\nGO\n" +
      input;
  }
  execFileSync("docker", args, { input, stdio });
}

if (!selected.length || selected.includes("redis"))
  execFileSync("docker", [...exec, "redis", "sh", "-s", "--", "--container"], {
    input: readFileSync("dev/seed-redis.sh", "utf8").replaceAll("\r\n", "\n"),
    stdio,
  });
