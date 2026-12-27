-- Convoy: the game side of a lobby. Talks to the Convoy app on this PC, loads the lobby's map,
-- shares your cars and shows everyone else's.
local M = {}
local socket = require("socket")
local APP_PORT, TOKEN = tonumber("@PORT@") or 25377, "@TOKEN@"

local conn, connecting, inbuf, outbuf = nil, nil, "", {}
local trusted = false
local lobby = nil          -- { pid, map, maxCars, udp, gen }
local clock, retryAt, slowAt = 0, 0, 0

local ready = false        -- the lobby's map is loaded
local mine = {}            -- vehicle id -> { slot, paint }
local soon = {}            -- vehicle id -> time to announce it
local others = {}          -- "pid:slot" -> { pid, slot, spec, vid, damage }
local owner = {}           -- vehicle id -> key in others
local names, lag = {}, {}
local mode = nil           -- the running game mode, as the host last described it
local hitches = {}         -- hitched pairs, so copies can be hooked up when they appear
local envSent, envAt = nil, 0
local waited = {}
local WALK, EXTRA, TRAFFIC = 60, 20, 100   -- where these slots start: people, trailers, traffic
local makingCopy = false

-- ---------------------------------------------------------------- the line to the app
local function send(t) if lobby then t.g = lobby.gen end if conn and trusted then outbuf[#outbuf + 1] = jsonEncode(t) .. "\n" end end

local clearOthers
local function drop()
  if conn then conn:close() end
  if connecting then connecting:close() end
  conn, connecting, inbuf, outbuf, trusted = nil, nil, "", {}, false
  retryAt = clock + 2
  if lobby then M.leave() end
end

local handle = {}
local function pump()
  if not conn then
    if connecting then
      local _, w = socket.select({}, { connecting }, 0)
      if w and #w > 0 and connecting:getpeername() then
        conn, connecting = connecting, nil
        conn:setoption("tcp-nodelay", true)
        outbuf = { jsonEncode({ t = "hello", token = TOKEN, game = beamng_versionb }) .. "\n" }
      elseif clock > retryAt then connecting:close() connecting = nil retryAt = clock + 2 end
    elseif clock > retryAt then
      connecting = socket.tcp()
      connecting:settimeout(0)
      connecting:connect("127.0.0.1", APP_PORT)
      retryAt = clock + 3
    end
    return
  end
  while outbuf[1] do
    local sent, err, part = conn:send(outbuf[1])
    if sent then table.remove(outbuf, 1)
    else
      if part and part > 0 then outbuf[1] = outbuf[1]:sub(part + 1) end
      if err == "closed" then return drop() end
      break
    end
  end
  for _ = 1, 200 do
    local line, err, part = conn:receive("*l")
    if line then
      line, inbuf = inbuf .. line, ""
      local ok, m = pcall(jsonDecode, line)
      if ok and type(m) == "table" then
        if not trusted then
          if m.t == "hello" and m.token == TOKEN then trusted = true else return drop() end
        elseif handle[m.t] then
          local fine, why = pcall(handle[m.t], m)
          if not fine then log("E", "convoy", tostring(m.t) .. ": " .. tostring(why)) end
        end
      end
    else
      inbuf = inbuf .. (part or "")
      if err == "closed" then return drop() end
      break
    end
    if not conn then return end
  end
end

-- ---------------------------------------------------------------- my cars
local function configOf(vid)
  local d = core_vehicle_manager.getVehicleData(vid)
  return d and d.config
end
local function paintOf(vid) local c = configOf(vid) return c and c.paints or nil end

local function isTraffic(vid)
  local veh = getObjectByID(vid)
  if not veh then return false end
  local t = gameplay_traffic and gameplay_traffic.getTrafficData()[vid]
  return veh.isTraffic == "true" or (t and t.isAi) or false
end
local function isExtra(model)
  local m = core_vehicles.getModel(model)
  local kind = m and m.model and m.model.Type
  return kind == "Trailer" or kind == "Prop"
end
local function freeSlot(vid, model)
  local from, count = 0, lobby.maxCars or 1
  if model == "unicycle" then from, count = WALK, 1
  elseif isTraffic(vid) then from, count = TRAFFIC, lobby.pid == 0 and lobby.traffic or 0
  elseif isExtra(model) then from, count = EXTRA, 4 end
  local used = {}
  for _, m in pairs(mine) do used[m.slot] = true end
  for s = from, from + count - 1 do if not used[s] then return s end end
end

local function pose(veh)
  local p, d, u = veh:getPosition(), veh:getDirectionVector(), veh:getDirectionVectorUp()
  return { p.x, p.y, p.z, d.x, d.y, d.z, u.x, u.y, u.z }
end

local function announce(vid)
  local veh = getObjectByID(vid)
  if not veh or not lobby or not ready or owner[vid] then return end
  local model = veh:getJBeamFilename()
  if veh.isParked == "true" then return end
  -- Traffic is only marked as traffic a moment after it appears, so wait before sharing a car nobody sits in.
  if lobby.pid == 0 and lobby.traffic > 0 and not isTraffic(vid) and be:getPlayerVehicleID(0) ~= vid and (waited[vid] or 0) < 8 then
    waited[vid] = (waited[vid] or 0) + 1
    soon[vid] = clock + 0.5
    return
  end
  if model == "unicycle" and not veh:getActive() then return end
  local slot = mine[vid] and mine[vid].slot or freeSlot(vid, model)
  if not slot then
    if isTraffic(vid) then return end
    ui_message("This lobby allows " .. lobby.maxCars .. " cars each. Friends cannot see this one.", 6, "convoy")
    return
  end
  local cfg = configOf(vid) or {}
  local paint = paintOf(vid)
  mine[vid] = { slot = slot, paint = jsonEncode(paint or {}) }
  send({ t = "car", slot = slot, spec = {
    model = model, pose = pose(veh), plate = veh:getDynDataFieldbyName("licenseText", 0),
    config = { partsTree = cfg.partsTree, parts = cfg.parts, vars = cfg.vars, paints = paint, mainPartName = cfg.mainPartName, format = cfg.format, model = cfg.model, itemId = nil },
  } })
  veh:queueLuaCommand(string.format("extensions.load('convoyCar') convoyCar.start('mine', %d, %d, %d)", lobby.udp, lobby.pid, slot))
end

-- ---------------------------------------------------------------- friends' cars
local function key(pid, slot) return pid .. ":" .. slot end

-- Hooks two shared cars together (or apart) when both are here.
local function vidOf(pid, slot)
  if lobby and pid == lobby.pid then for vid, m in pairs(mine) do if m.slot == slot then return vid end end return end
  local o = others[key(pid, slot)]
  return o and o.vid
end
local function hook(h)
  local a, b = vidOf(h.pid, h.slot), vidOf(h.pid2, h.slot2)
  if not a or not b or (mine[a] and mine[b]) then return end
  for _, vid in ipairs({ a, b }) do
    local veh = getObjectByID(vid)
    if veh then veh:queueLuaCommand(string.format("if convoyCar then convoyCar.couple(%s, %q) end", tostring(h.on), h.tag)) end
  end
end

local function removeCopy(k, forget)
  local o = others[k]
  if not o then return end
  local vid = o.vid
  o.vid = nil
  if vid then
    owner[vid] = nil
    local veh = getObjectByID(vid)
    if veh then veh:delete() end
  end
  if forget then others[k] = nil end
end
clearOthers = function() for k in pairs(shallowcopy(others)) do removeCopy(k, true) end end

local function vec(t, i) return vec3(tonumber(t[i]) or 0, tonumber(t[i + 1]) or 0, tonumber(t[i + 2]) or 0) end

local function sendDamage(veh, o)
  if not o.damage then return end
  local b, l = {}, {}
  for cid in pairs(o.damage.b) do b[#b + 1] = cid end
  for cid, len in pairs(o.damage.l) do l[#l + 1] = cid l[#l + 1] = len end
  if #b + #l > 0 then veh:queueLuaCommand(string.format("convoyCar.damage(%q)", jsonEncode({ b = b, l = l }))) end
end

local function spawnCopy(k)
  local o = others[k]
  if not o or o.vid or not ready then return end
  local s = o.spec
  if type(s.model) ~= "string" or not s.model:match("^[%w_%-%.]+$") or not FS:directoryExists("/vehicles/" .. s.model .. "/") then
    if not o.missing then
      o.missing = true
      ui_message((names[o.pid] or "A friend") .. " is driving a modded car you do not have.", 8, "convoy" .. k)
    end
    return
  end
  local player = be:getPlayerVehicleID(0)
  makingCopy = true
  local ok, veh = pcall(core_vehicles.spawnNewVehicle, s.model, {
    config = s.config, pos = vec(s.pose, 1), rot = quat(0, 0, 1, 0) * quatFromDir(vec(s.pose, 4), vec(s.pose, 7)),
    autoEnterVehicle = false, canSpawnAnotherVehicleCheck = false, safeSpawn = false, licenseText = type(s.plate) == "string" and s.plate:sub(1, 20) or nil,
  })
  makingCopy = false
  if not ok or not veh then log("E", "convoy", "could not make a copy of " .. s.model .. ": " .. tostring(veh)) return end
  local vid = veh:getID()
  o.vid = vid
  owner[vid] = k
  mine[vid], soon[vid] = nil, nil
  veh.playerUsable = false
  if player and player >= 0 and be:getPlayerVehicleID(0) == vid then be:enterVehicle(0, getObjectByID(player)) end
  veh:queueLuaCommand(string.format("extensions.load('convoyCar') convoyCar.start('theirs', %d, %d, %d) convoyCar.lag(%f)", lobby.udp, o.pid, o.slot, lag[o.pid] or 0))
  sendDamage(veh, o)
  if o.parts then veh:queueLuaCommand(string.format("convoyCar.parts(%q)", jsonEncode(o.parts))) end
  for _, h in pairs(hitches) do if key(h.pid, h.slot) == k or key(h.pid2, h.slot2) == k then hook(h) end end
end

local function rotationTo(veh, d, u)
  return quatFromDir(veh:getDirectionVector(), veh:getDirectionVectorUp()):inversed() * quatFromDir(d, u)
end
-- Moves a copy without repairing it.
function M.place(vid, x, y, z, dx, dy, dz, ux, uy, uz, vx, vy, vz)
  local veh = getObjectByID(vid)
  if not veh or not owner[vid] then return end
  local r, node = rotationTo(veh, vec3(dx, dy, dz), vec3(ux, uy, uz)), veh:getRefNodeId()
  veh:setClusterPosRelRot(node, x, y, z, r.x, r.y, r.z, r.w)
  veh:applyClusterVelocityScaleAdd(node, 0, vx, vy, vz)
end
local function repair(o, p)
  local veh = o.vid and getObjectByID(o.vid)
  if not veh then return end
  local pos = p and vec(p, 1) or veh:getPosition()
  local d, u = p and vec(p, 4) or veh:getDirectionVector(), p and vec(p, 7) or veh:getDirectionVectorUp()
  local r = quat(0, 0, 1, 0) * quatFromDir(d, u)
  veh:setPositionRotation(pos.x, pos.y, pos.z, r.x, r.y, r.z, r.w)
  veh:resetBrokenFlexMesh()
end

-- ---------------------------------------------------------------- calls from inside the cars
function M.onDamage(vid, json)
  local m = mine[vid]
  local d = m and jsonDecode(json)
  if d then send({ t = "damage", slot = m.slot, b = d.b, l = d.l }) end
end
function M.onHeal(vid)
  local o = owner[vid] and others[owner[vid]]
  if not o then return end
  repair(o)
  local veh = getObjectByID(vid)
  if veh then sendDamage(veh, o) end
end
-- A copy was knocked by my car: tell its owner how hard.
function M.onHit(vid, json)
  local o = owner[vid] and others[owner[vid]]
  local h = o and jsonDecode(json)
  local m = h and mine[h.id]
  if m then send({ t = "hit", pid2 = o.pid, slot2 = o.slot, slot = m.slot, dv = h.dv }) end
end
function M.onParts(vid, json)
  local m, p = mine[vid], jsonDecode(json)
  if m and p then send({ t = "parts", slot = m.slot, d = p.d, h = p.h }) end
end
function M.onCouplerAttached(a, b, na, nb)
  if a == b or not lobby then return end
  local ma, mb = mine[a], mine[b]
  if not ma and not mb then return end
  local function who(vid, m) if m then return lobby.pid, m.slot end local o = owner[vid] and others[owner[vid]] if o then return o.pid, o.slot end end
  local p1, s1 = who(a, ma)
  local p2, s2 = who(b, mb)
  if not p1 or not p2 then return end
  if p1 ~= lobby.pid then p1, s1, p2, s2 = p2, s2, p1, s1 a, b, na, nb = b, a, nb, na end
  local tag = ""
  for _, t in ipairs({ { a, na }, { b, nb } }) do
    local d = core_vehicle_manager.getVehicleData(t[1])
    local n = d and d.vdata and d.vdata.nodes[t[2]]
    if n and (n.couplerTag or n.tag) then tag = tostring(n.couplerTag or n.tag) break end
  end
  send({ t = "couple", slot = s1, pid2 = p2, slot2 = s2, tag = tag, on = true })
end
function M.onCouplerDetached(a, b)
  if a == b or not lobby then return end
  local m = mine[a] or mine[b]
  if m then send({ t = "couple", slot = m.slot, on = false }) end
end
function M.onReport(vid, json) send({ t = "report", vid = vid, own = mine[vid] ~= nil, data = jsonDecode(json) }) end

-- ---------------------------------------------------------------- messages from the app
local function sameMap(a, b) return a and b and a:lower():match("levels/([^/]+)") == b:lower():match("levels/([^/]+)") end

local function shareAll()
  for _, name in ipairs(scenetree.findClassObjects("BeamNGVehicle") or {}) do
    local veh = scenetree.findObject(name)
    if veh and not owner[veh:getID()] then soon[veh:getID()] = clock + 0.5 end
  end
end
local overlay
-- A map puts every player on the same spot. Each friend gets a place of their own, in rows of
-- three behind the host, before anyone's car appears.
local arriving, fresh = nil, false
local function park()
  local veh = getPlayerVehicle(0)
  if lobby.pid == 0 then return true end
  if not veh then return false end
  local p, f = veh:getPosition(), vec3(veh:getDirectionVector())
  local taken = fresh
  for _, o in pairs(others) do
    local at = o.spec and o.spec.pose
    if type(at) == "table" and at[3] and vec3(at[1], at[2], at[3]):distance(p) < 6 then taken = true end
  end
  if not taken then return true end
  f.z = 0
  f:normalize()
  local side, row = ({ [0] = 0, 1, -1 })[lobby.pid % 3], math.floor(lobby.pid / 3)
  local to = p + vec3(f.y, -f.x, 0) * (side * 4) - f * (row * 8)
  spawn.safeTeleport(veh, to, quatFromDir(f, vec3(0, 0, 1)), nil, nil, false, nil, true)
  return true
end
local function enter()
  arriving, ready = nil, true
  if gameplay_traffic then
    if lobby.pid == 0 and lobby.traffic > 0 then gameplay_traffic.setupTraffic(lobby.traffic, { activeAmount = lobby.traffic, simpleVehs = true })
    else gameplay_traffic.deleteVehicles() end
  end
  send({ t = "ready", map = lobby.map })
  shareAll()
  for k in pairs(others) do spawnCopy(k) end
end

function handle.session(m)
  clearOthers()
  mine, soon, names, lag, ready = {}, {}, {}, {}, false
  lobby = { pid = m.pid, map = m.map, maxCars = m.maxCars, udp = m.udp, gen = m.gen, traffic = m.traffic or 0 }
  mode, hitches, envSent = nil, {}, nil
  for _, mod in ipairs(m.mods or {}) do
    if type(mod) == "string" then
      if not core_modmanager.getMods()[mod] then pcall(core_modmanager.workOffChangedMod, "/mods/" .. mod .. ".zip", "added") end
      pcall(core_modmanager.activateMod, mod)
    end
  end
  if not FS:fileExists(m.map) then
    send({ t = "nomap", map = m.map })
    lobby = nil
    return
  end
  if sameMap(getMissionFilename(), m.map) and worldReadyState == 2 then arriving, fresh = clock, false
  else arriving, fresh = nil, true freeroam_freeroam.startFreeroam(m.map) end
end
function handle.finish() M.leave() end
function handle.names(m)
  names = {}
  overlay('names', { me = lobby and lobby.pid, list = m.list })
  for _, p in ipairs(m.list or {}) do names[p.pid] = tostring(p.name) end
end
function handle.car(m)
  local k = key(m.pid, m.slot)
  removeCopy(k, true)
  others[k] = { pid = m.pid, slot = m.slot, spec = m.spec, damage = { b = {}, l = {} } }
  spawnCopy(k)
end
function handle.gone(m) removeCopy(key(m.pid, m.slot), true) end
function handle.left(m) for k, o in pairs(shallowcopy(others)) do if o.pid == m.pid then removeCopy(k, true) end end end
function handle.reset(m)
  local o = others[key(m.pid, m.slot)]
  if not o then return end
  o.damage = { b = {}, l = {} }
  o.spec.pose = m.pose
  repair(o, m.pose)
end
function handle.damage(m)
  local o = others[key(m.pid, m.slot)]
  if not o then return end
  for _, cid in ipairs(m.b or {}) do o.damage.b[cid] = true end
  for i = 1, #(m.l or {}) - 1, 2 do o.damage.l[m.l[i]] = m.l[i + 1] end
  local veh = o.vid and getObjectByID(o.vid)
  if veh then veh:queueLuaCommand(string.format("convoyCar.damage(%q)", jsonEncode({ b = m.b or {}, l = m.l or {} }))) end
end
function handle.paint(m)
  local o = others[key(m.pid, m.slot)]
  if not o or type(m.paints) ~= "table" then return end
  o.spec.config.paints = m.paints
  if o.vid then for i = 1, 3 do if m.paints[i] then core_vehicle_manager.liveUpdateVehicleColors(o.vid, nil, i, m.paints[i]) end end end
end
function handle.lag(m)
  lag[m.pid] = m.ms
  for _, o in pairs(others) do
    local veh = o.pid == m.pid and o.vid and getObjectByID(o.vid)
    if veh then veh:queueLuaCommand(string.format("if convoyCar then convoyCar.lag(%f) end", m.ms)) end
  end
end
function handle.say(m) overlay('chat', { text = tostring(m.text) }) end
function handle.chat(m) overlay('chat', { name = names[m.pid] or 'Friend', text = tostring(m.text), mine = lobby and m.pid == lobby.pid }) end
function handle.menu(m) overlay('menu', m) end
function handle.parts(m)
  local o = others[key(m.pid, m.slot)]
  if not o then return end
  o.parts = o.parts or { d = {}, h = {} }
  for k, s in pairs(m.d or {}) do o.parts.d[k] = s end
  for k, x in pairs(m.h or {}) do o.parts.h[k] = x end
  local veh = o.vid and getObjectByID(o.vid)
  if veh then veh:queueLuaCommand(string.format("if convoyCar then convoyCar.parts(%q) end", jsonEncode({ d = m.d or {}, h = m.h or {} }))) end
end
function handle.couple(m)
  local k = key(m.pid, m.slot)
  if m.on then hitches[k] = m hook(m) elseif hitches[k] then local h = hitches[k] hitches[k] = nil h.on = false hook(h) end
end
function handle.hit(m)
  local o = others[key(m.pid, m.by)]
  for vid, my in pairs(mine) do
    if my.slot == m.slot and o and o.vid and type(m.dv) == "table" then
      local veh = getObjectByID(vid)
      if veh then veh:queueLuaCommand(string.format("if convoyCar then convoyCar.hit(%d,%f,%f,%f) end", o.vid, m.dv[1], m.dv[2], m.dv[3])) end
    end
  end
end

-- Time, weather and gravity come from the host.
local ENV = { "time", "windSpeed", "cloudCover", "fogDensity", "fogAtmosphereHeight", "numOfDrops", "gravity", "temperatureC" }
function handle.env(m)
  local s = {}
  for _, k in ipairs(ENV) do local x = tonumber(m.env[k]) if x and x == x and math.abs(x) < 1e6 then s[k] = x end end
  s.play = m.env.play == true
  core_environment.setState(s, 1)
end
local function shareEnv()
  if lobby.pid ~= 0 then return end
  local now = core_environment.getState()
  if not now then return end
  local s, other = { play = now.play == true or now.play == 1 }, ""
  for _, k in ipairs(ENV) do s[k] = tonumber(now[k]) if k ~= "time" then other = other .. tostring(s[k]) end end
  local jumped = not envSent or math.abs((s.time or 0) - (envSent.time or 0)) > 0.004
  if other .. tostring(s.play) ~= (envSent and envSent.other) or (not s.play and jumped) or clock > envAt then
    envAt = clock + 15
    send({ t = "env", env = s })
    envSent = { time = s.time, other = other .. tostring(s.play) }
  end
end

-- Cars far away are put to sleep, which keeps big lobbies fast.
local function myPlace()
  local v = getPlayerVehicle(0)
  return v and v:getPosition() or core_camera.getPosition()
end
function handle.far(m)
  if not ready then return end
  local me = myPlace()
  for k, p in pairs(m.at or {}) do
    local o = others[k]
    local veh = o and o.vid and getObjectByID(o.vid)
    if veh then
      local d = me:distance(vec3(p[1], p[2], p[3]))
      if d > 700 and not o.asleep then o.asleep = true veh:setActive(0)
      elseif d < 550 and o.asleep then
        o.asleep = nil
        veh:setActive(1)
        o.spec.pose[1], o.spec.pose[2], o.spec.pose[3] = p[1], p[2], p[3] + 0.3
        repair(o, o.spec.pose)
        sendDamage(veh, o)
      end
      o.at = p
    end
  end
end

-- ---------------------------------------------------------------- game modes: the host's app decides, this shows it
local function eachOfMine(cmd)
  for vid, m in pairs(mine) do
    local veh = m.slot < EXTRA and getObjectByID(vid)
    if veh then veh:queueLuaCommand(cmd) end
  end
end
function handle.mode(m)
  local before = mode
  mode = m.phase and m or nil
  local hold = mode and mode.hold and mode.hold[tostring(lobby.pid)] or false
  if hold ~= (before and before.held or false) then eachOfMine(string.format("controller.setFreeze(%d)", hold and 1 or 0)) end
  if mode then mode.held = hold end
  overlay('mode', mode or {})
end
function handle.grid(m)
  local veh = getPlayerVehicle(0)
  if not veh or not mine[veh:getID()] then return end
  spawn.safeTeleport(veh, vec3(m.pose[1], m.pose[2], m.pose[3]), quatFromDir(vec3(m.pose[4], m.pose[5], 0):normalized(), vec3(0, 0, 1)), true, nil, true)
end
-- Picks a route along the map's roads, starting near the host.
function handle.route(m)
  local g = map.getMap()
  local start, other = map.findClosestRoad(myPlace())
  local path, seen, len = {}, {}, 0
  if g and start and g.nodes[start] then
    math.randomseed(os.time())
    local n, dir = start, nil
    while n and len < m.km * 1000 + 60 do
      path[#path + 1] = vec3(g.nodes[n].pos)
      seen[n] = true
      local best, score
      for to, link in pairs(g.nodes[n].links) do
        if not seen[to] and g.nodes[to] and (link.drivability or 1) > 0.5 then
          local d = (g.nodes[to].pos - g.nodes[n].pos):normalized()
          local s = (dir and d:dot(dir) or 0) + math.random() * 0.8 + math.min(g.nodes[to].radius or 3, 6) * 0.15 + (tableSize(g.nodes[to].links) > 1 and 1 or 0)
          if not best or s > score then best, score = to, s end
        end
      end
      if best then
        dir = (g.nodes[best].pos - g.nodes[n].pos):normalized()
        len = len + g.nodes[best].pos:distance(g.nodes[n].pos)
      end
      n = best
    end
  end
  if len < 500 then return send({ t = "route", points = {} }) end
  local function at(want)
    local gone = 0
    for i = 2, #path do
      local d = path[i]:distance(path[i - 1])
      if gone + d >= want then return path[i - 1] + (path[i] - path[i - 1]) * ((want - gone) / d), (path[i] - path[i - 1]):normalized() end
      gone = gone + d
    end
    return path[#path], (path[#path] - path[#path - 1]):normalized()
  end
  local points, grid = {}, {}
  for d = 60 + 150, len, 150 do local p = at(d) points[#points + 1] = { p.x, p.y, p.z } end
  for i = 0, 31 do
    local p, d = at(math.max(1, 56 - math.floor(i / 2) * 7))
    local side = vec3(d.y, -d.x, 0) * (i % 2 == 0 and 1.8 or -1.8)
    grid[#grid + 1] = { p.x + side.x, p.y + side.y, p.z + 0.5, d.x, d.y }
  end
  send({ t = "route", points = points, grid = grid })
end

-- ---------------------------------------------------------------- the menu and chat inside the game
local shown, overlayAt = {}, 0
-- Everything is percent-encoded, so text from other players can never act as code.
local function encode(t) return (jsonEncode(t):gsub("[^%w%-_%.]", function(c) return string.format("%%%02X", c:byte()) end)) end
overlay = function(kind, data)
  if kind ~= 'chat' and kind ~= 'open' then shown[kind] = data end
  be:queueJS(string.format("window.convoyUi&&window.convoyUi('%s',JSON.parse(decodeURIComponent('%s')))", kind, encode(data)))
end
local function keepOverlay()
  be:queueJS("if(!window.convoyUi&&!document.getElementById('convoyScript')){var s=document.createElement('script');s.id='convoyScript';s.src='/ui/convoy/overlay.js';document.head.appendChild(s)}")
end
function M.menu() if lobby then overlay('open', { what = 'menu' }) end end
function M.chat() if lobby then overlay('open', { what = 'chat' }) end end
-- What the player did in the menu.
function M.ui(text)
  local m = jsonDecode((tostring(text):gsub("%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end)))
  if type(m) ~= "table" or not lobby then return end
  if m.t == "hello" then for k, d in pairs(shown) do overlay(k, d) end return end
  if m.t == "goto" then
    if mode and mode.phase then return ui_message("You cannot do that during a game.", 4, "convoy") end
    for _, o in pairs(others) do
      if o.pid == m.pid and o.slot < EXTRA then
        local veh, to = getPlayerVehicle(0), o.vid and getObjectByID(o.vid)
        local p = o.asleep and o.at and vec3(o.at[1], o.at[2], o.at[3]) or to and to:getPosition()
        if veh and p then spawn.safeTeleport(veh, p + vec3(4, 0, 0.5), nil, nil, nil, nil, nil, false) end
        return
      end
    end
    return
  end
  if m.t == "chat" or m.t == "do" then send(m) end
end
function handle.report() for _, t in ipairs({ mine, owner }) do for vid in pairs(t) do
  local veh = getObjectByID(vid)
  if veh then veh:queueLuaCommand("if convoyCar then convoyCar.report() end") end
end end end

function M.leave()
  if mode and mode.held then eachOfMine("controller.setFreeze(0)") end
  mode, hitches, shown = nil, {}, {}
  overlay('off', {})
  shown = {}
  clearOthers()
  for vid in pairs(mine) do
    local veh = getObjectByID(vid)
    if veh then veh:queueLuaCommand("if convoyCar then convoyCar.stop() end") end
  end
  lobby, ready, arriving, mine, soon = nil, false, nil, {}, {}
end

-- ---------------------------------------------------------------- game events
function M.onVehicleSpawned(vid)
  if makingCopy or not lobby then return end
  if owner[vid] then -- the copy's own code was reloaded
    local o = others[owner[vid]]
    local veh = getObjectByID(vid)
    if o and veh then
      veh:queueLuaCommand(string.format("extensions.load('convoyCar') convoyCar.start('theirs', %d, %d, %d)", lobby.udp, o.pid, o.slot))
      sendDamage(veh, o)
    end
    return
  end
  soon[vid] = clock + 0.4
end
function M.onVehicleDestroyed(vid)
  soon[vid], waited[vid] = nil, nil
  if mine[vid] then send({ t = "gone", slot = mine[vid].slot }) mine[vid] = nil end
  local k = owner[vid]
  if k then -- deleted by the player: bring it back, the friend is still driving it
    owner[vid] = nil
    if others[k] then others[k].vid = nil others[k].again = clock + 1.5 end
  end
end
function M.onVehicleResetted(vid)
  local m = mine[vid]
  local veh = getObjectByID(vid)
  if m and mode and mode.held then veh:queueLuaCommand("controller.setFreeze(1)") end
  if m and veh then send({ t = "reset", slot = m.slot, pose = pose(veh) }) end
end
function M.onVehicleActiveChanged(vid, active)
  local veh = getObjectByID(vid)
  if not lobby or not ready or not veh or owner[vid] or veh:getJBeamFilename() ~= "unicycle" then return end
  if active then soon[vid] = clock + 0.2
  elseif mine[vid] then send({ t = "gone", slot = mine[vid].slot }) mine[vid] = nil end
end
function M.onVehicleSwitched(_, vid)
  if mine[vid] then send({ t = "drive", slot = mine[vid].slot }) end
end
function M.onWorldReadyState(state)
  if state == 2 and lobby and not ready then
    if sameMap(getMissionFilename(), lobby.map) then arriving, fresh = clock, true end
  end
end
function M.onClientEndMission()
  mine, soon, owner, arriving = {}, {}, {}, nil
  for _, o in pairs(others) do o.vid = nil end
  if ready then
    ready = false
    send({ t = "away" })
  end
end

local white, plate = ColorF(1, 1, 1, 1), ColorI(21, 24, 26, 190)
local yellow, faint = ColorF(1, 0.8, 0.25, 0.55), ColorF(1, 0.8, 0.25, 0.18)
local red, blue = ColorI(190, 40, 30, 210), ColorI(30, 80, 190, 210)
function M.onUpdate(dt)
  clock = clock + (dt or 0)
  pump()
  if clock > overlayAt then overlayAt = clock + 3 if lobby then keepOverlay() end end
  if lobby and arriving and (park() or clock > arriving + 4) then enter() end
  if not lobby or not ready then return end
  for vid, at in pairs(shallowcopy(soon)) do if clock >= at then soon[vid] = nil announce(vid) end end
  if clock > slowAt then
    slowAt = clock + 1.5
    shareEnv()
    for vid, m in pairs(mine) do
      local p = paintOf(vid)
      local s = jsonEncode(p or {})
      if s ~= m.paint then m.paint = s send({ t = "paint", slot = m.slot, paints = p }) end
    end
    for k, o in pairs(others) do if o.again and clock > o.again then o.again = nil spawnCopy(k) end end
  end
  local cam = core_camera.getPosition()
  local mark = mode and mode.points and mode.points[(mode.next and mode.next[tostring(lobby.pid)] or 0) + 1]
  if mark then
    local p = vec3(mark[1], mark[2], mark[3])
    debugDrawer:drawCylinder(p, p + vec3(0, 0, 60), 0.8, yellow)
    debugDrawer:drawCylinder(p, p + vec3(0, 0, 0.4), 9, faint)
  end
  if mode and mode.hideNames then return end
  for vid, k in pairs(owner) do
    local veh = getObjectByID(vid)
    local o = others[k]
    if veh and o and not o.asleep and o.slot < TRAFFIC then
      local p = veh:getPosition()
      if cam:squaredDistance(p) < 300 * 300 then
        debugDrawer:drawTextAdvanced(vec3(p.x, p.y, p.z + 1.9), String(names[o.pid] or "Friend"), white, true, false, (function(r) return r == 'it' and red or r == 'cop' and blue or plate end)(mode and mode.roles and mode.roles[tostring(o.pid)]))
      end
    end
  end
end
function M.onInit() setExtensionUnloadMode(M, "manual") end
function M.onExtensionUnloaded() drop() end
function M.onExit() drop() end
return M
