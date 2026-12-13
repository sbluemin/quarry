#!/bin/sh
# Populate both databases without overwriting local edits or appending duplicates.
set -eu
if [ "${1:-}" != --container ]; then
  cd "$(dirname "$0")/.."
  exec docker compose -p quarry-dev -f dev/redis.compose.yml exec -T redis sh -s -- --container < dev/seed-redis.sh
fi
for i in $(seq 1 45); do
  if redis-cli -p 17000 cluster info | grep -q '^cluster_state:ok'; then break; fi
  sleep 1
done
redis-cli -p 17000 cluster info | grep -q '^cluster_state:ok' || { echo "Redis Cluster is not ready" >&2; exit 1; }

for port in 6379 17000; do
  seed() {
    key=$1
    shift
    if [ "$(redis-cli -p "$port" -c -e --raw exists "$key")" = 0 ]; then
      command=$1
      shift
      redis-cli -p "$port" -c -e --raw "$command" "$key" "$@" >/dev/null
    fi
  }
  seed session:1001 SET '{"customer":1001,"region":"서울","cart":["SKU-104","SKU-210"],"locale":"ko-KR"}' EX 86400
  seed session:1002 SET '{"customer":1002,"region":"부산","cart":[],"locale":"ko-KR"}' EX 43200
  seed session:1003 SET '{"customer":1003,"region":"제주","cart":["SKU-312"],"locale":"ko-KR"}' EX 3600
  seed checkout:welcome SET '첫 주문 무료 배송'
  seed orders:today SET 128
  seed inventory:SKU-104 HSET name '린넨 셔츠' price 54000 stock 108 reserved 6 warehouse ICN
  seed inventory:SKU-210 HSET name '레더 크로스백' price 89000 stock 48 reserved 11 warehouse GMP
  seed inventory:SKU-312 HSET name '코튼 토트백' price 26000 stock 209 reserved 3 warehouse ICN
  seed leaderboard:products ZADD 578 SKU-104 931 SKU-210 410 SKU-312 306 SKU-405 350 SKU-152
  seed queue:shipping RPUSH ORD-1024 ORD-1028 ORD-1031 ORD-1044
  seed queue:returns RPUSH ORD-1002 ORD-1016
  seed users:active SADD 1001 1002 1003 1014 1020 1023
  seed events:orders XADD '*' order ORD-1044 status paid amount 89000
  echo "Seeded Redis port $port"
done
