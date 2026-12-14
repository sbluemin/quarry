-- Always verify the visible rows, even when a second, whole-key check
-- was possible. An expiry conflict has its own actionable message.
local key, kind = KEYS[1], ARGV[1]
local digest, expiry = table.remove(ARGV), table.remove(ARGV)
if not count[kind] or redis.call('TYPE', key).ok ~= kind or redis.call(count[kind], key) ~= tonumber(ARGV[2]) then
  return 0
end
if expiry ~= '' then
  if expiry == '-1' then
    if redis.call('PTTL', key) ~= -1 then return -1 end
  elseif redis.call('PEXPIRETIME', key) ~= tonumber(expiry) then return -1 end
end
if digest ~= '' and fingerprint(key, kind) ~= digest then return 0 end
if kind == 'string' then
  if redis.call('GET', key) ~= ARGV[3] then return 0 end
elseif kind == 'list' then
  local first = tonumber(ARGV[3])
  local rows = redis.call('LRANGE', key, first, first + #ARGV - 4)
  if #rows ~= #ARGV - 3 then return 0 end
  for i, value in ipairs(rows) do
    if value ~= ARGV[i+3] then return 0 end
  end
elseif kind == 'set' then
  for i=3,#ARGV do
    if redis.call('SISMEMBER', key, ARGV[i]) == 0 then return 0 end
  end
elseif kind == 'hash' or kind == 'zset' then
  local read = kind == 'hash' and 'HGET' or 'ZSCORE'
  for i=3,#ARGV,2 do
    local value = redis.call(read, key, ARGV[i])
    if value ~= ARGV[i+1] and not (kind == 'zset' and value and
      tonumber(value) and tonumber(value) == tonumber(ARGV[i+1])) then return 0 end
  end
elseif kind == 'stream' then
  local index = 3
  while index <= #ARGV do
    local id, length = ARGV[index], tonumber(ARGV[index+1])
    local entry = redis.call('XRANGE', key, id, id, 'COUNT', 1)[1]
    if not entry or entry[1] ~= id or #entry[2] ~= length then return 0 end
    for i, value in ipairs(entry[2]) do
      if value ~= ARGV[index+1+i] then return 0 end
    end
    index = index + 2 + length
  end
else
  return 0
end
return redis.call('DEL', key)
