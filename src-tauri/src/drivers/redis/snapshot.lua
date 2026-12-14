-- Only fingerprint small collections. Repeat both limits
-- in the script: another client may have replaced the key since browsing.
local count = {string='STRLEN', list='LLEN', hash='HLEN', set='SCARD', zset='ZCARD', stream='XLEN'}
local function bounded(key, kind)
  if not count[kind] or redis.call('TYPE', key).ok ~= kind
    or redis.call(count[kind], key) > 1000 then return false end
  local bytes = redis.call('MEMORY', 'USAGE', key, 'SAMPLES', 0)
  return bytes and bytes <= 524288
end
-- The order and every byte matter, including repeated and binary entries.
-- Use a length-delimited encoding independent of Redis's storage layout.
local function list_digest(items)
  return redis.sha1hex(cmsgpack.pack(items))
end
local function fingerprint(key, kind)
  if not bounded(key, kind) then return false end
  if kind == 'list' then return list_digest(redis.call('LRANGE', key, 0, -1)) end
  return redis.sha1hex(redis.call('DUMP', key))
end
