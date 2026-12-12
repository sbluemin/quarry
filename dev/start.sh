#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose up -d
run_sql() {
 case "$1" in
 mysql) docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --default-character-set=utf8mb4 -uroot quarry_demo';;
 mariadb) docker compose exec -T mariadb sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --default-character-set=utf8mb4 -uroot quarry_demo';;
 sqlserver) docker compose exec -T sqlserver sh -c '/opt/mssql-tools18/bin/sqlcmd -b -C -U sa -P "$MSSQL_SA_PASSWORD"';;
 mongodb) docker compose exec -T mongodb sh -c 'mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --file /dev/stdin';;
 esac
}
for db in mysql mariadb sqlserver mongodb; do
 for n in {1..90}; do
  if [[ $db == mongodb ]]; then test_query='db.runCommand({ping:1})'; else test_query='SELECT 1'; fi
  if echo "$test_query" | run_sql "$db" &>/dev/null; then break; fi
  sleep 2
 done
 echo "Seeding $db"
 case "$db" in
  mongodb) run_sql mongodb < dev/seed-mongo.js;;
  sqlserver) { printf "IF DB_ID('quarry_demo') IS NULL CREATE DATABASE quarry_demo;\nGO\nUSE quarry_demo;\nGO\n"; node dev/seed-sql.mjs sqlserver; } | run_sql sqlserver;;
  *) node dev/seed-sql.mjs | run_sql "$db";;
 esac
done
bash dev/seed-redis.sh
