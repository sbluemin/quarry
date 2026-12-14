-- Only fingerprint small, partially visible collections. Repeat both limits
-- in the script: another client may have replaced the key since browsing.
local count = {string='STRLEN', list='LLEN', hash='HLEN', set='SCARD', zset='ZCARD', stream='XLEN'}
local function fingerprint(key, kind)
  if not count[kind] or redis.call('TYPE', key).ok ~= kind
    or redis.call(count[kind], key) > 1000 then return false end
  local bytes = redis.call('MEMORY', 'USAGE', key, 'SAMPLES', 0)
  if not bytes or bytes > 524288 then return false end
  return redis.sha1hex(redis.call('DUMP', key))
end
