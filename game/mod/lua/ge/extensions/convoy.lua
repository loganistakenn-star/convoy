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
local driving = {}         -- pid -> the slot that player is sitting in
local watch = nil          -- whose car I am looking at, see 'watching a friend'
local hold = { size = 1, far = 400, on = true, style = 2 }   -- how the player wants name tags, from the app
local hitches = {}         -- hitched pairs, so copies can be hooked up when they appear
local envSent, envAt = nil, 0
local waited = {}
local WALK, EXTRA, TRAFFIC = 60, 20, 100   -- where these slots start: people, trailers, traffic
local makingCopy = false
local H                    -- cops and runners: see convoyParts/chase.lua
local W                    -- rain and storms: see convoyParts/weather.lua
local T                    -- riding along, marked places, questions, replays: see convoyParts/together.lua
local later = {}           -- what friends did while I was watching a replay
local lastMine = nil       -- the car of mine I drove last

-- ---------------------------------------------------------------- the line to the app
local function send(t) if lobby then t.g, t.w = lobby.gen, lobby.w end if conn and trusted then outbuf[#outbuf + 1] = jsonEncode(t) .. "\n" end end

local clearOthers, overlay, stopWatching
local function drop()
  if conn then conn:close() end
  if connecting then connecting:close() end
  if trusted then overlay("link", { up = false }) end
  conn, connecting, inbuf, outbuf, trusted = nil, nil, "", {}, false
  retryAt = clock + 2
  if lobby then M.leave() end
end

local handle = {}
-- During a replay the cars belong to the recording, so everything about cars waits until it is over.
local NOW = { session = 1, there = 1, finish = 1, prefs = 1, names = 1, lag = 1, say = 1, chat = 1, ask = 1, answer = 1, mark = 1, ride = 1, drive = 1, chase = 1, blips = 1, arrest = 1, test = 1, perf = 1, report = 1 }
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
      -- Things for the Convoy screen go straight through. They are JSON the app wrote itself.
      local forScreen = trusted and line:sub(1, 9) == '{"t":"ui"'
      if forScreen then be:queueJS('window.convoyUi&&window.convoyUi("app",' .. line .. ')') end
      local ok, m = true, nil
      if not forScreen then ok, m = pcall(jsonDecode, line) end
      if ok and type(m) == "table" then
        if not trusted then
          if m.t == "hello" and m.token == TOKEN then trusted = true overlay("link", { up = true }) else return drop() end
        elseif handle[m.t] and T.viewing() and not NOW[m.t] then if m.t ~= "far" then later[#later + 1] = m end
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
  T.carsChanged()
  if be:getPlayerVehicleID(0) == vid then send({ t = "drive", slot = slot }) end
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

-- A car removed while a replay is closing comes back with it, so for a moment it is looked for again.
local gone = {}
local function sweep()
  for vid, at in pairs(shallowcopy(gone)) do
    local veh = not owner[vid] and core_replay.getState() ~= 'playback' and getObjectByID(vid)
    if veh then veh:delete() end
    if clock > at then gone[vid] = nil end
  end
end
local function removeCopy(k, forget)
  local o = others[k]
  if not o then return end
  local vid = o.vid
  o.vid = nil
  if vid then
    T.freeSeats(vid)
    T.carsChanged()
    owner[vid] = nil
    gone[vid] = clock + 3
    local veh = getObjectByID(vid)
    if veh then veh:delete() end
  end
  if forget then others[k] = nil end
end
clearOthers = function() for k in pairs(shallowcopy(others)) do removeCopy(k, true) end end

local function vec(t, i) return vec3(tonumber(t[i]) or 0, tonumber(t[i + 1]) or 0, tonumber(t[i + 2]) or 0) end

-- Damage goes to a copy as plain Lua tables of numbers, a small part at a time.
local function listOf(t)
  local out = {}
  for _, x in ipairs(t) do if type(x) == "number" then out[#out + 1] = string.format("%.5g", x) end end
  return "{" .. table.concat(out, ",") .. "}"
end
local function passDamage(veh, b, l) veh:queueLuaCommand(string.format("if convoyCar then convoyCar.damage(%s,%s) end", listOf(b), listOf(l))) end
local function sendDamage(veh, o)
  if not o.damage or o.old then return end
  local b, l = {}, {}
  for cid in pairs(o.damage.b) do b[#b + 1] = cid end
  for cid, len in pairs(o.damage.l) do l[#l + 1] = cid l[#l + 1] = len end
  if #b + #l > 0 then passDamage(veh, b, l) end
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
  T.carsChanged()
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
function M.onDamage(vid, b, l)
  local m = mine[vid]
  if m and lobby and trusted then outbuf[#outbuf + 1] = string.format('{"t":"damage","g":%d,"w":%d,"slot":%d,"b":%s,"l":%s}\n', lobby.gen, lobby.w, m.slot, b, l) end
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
function M.onCrash(vid, json) local c = jsonDecode(json) if c and lobby then T.onCrash(vid, c.hard, c.ago) end end
function M.onReport(vid, json) send({ t = "report", vid = vid, own = mine[vid] ~= nil, data = jsonDecode(json) }) end

-- ---------------------------------------------------------------- messages from the app
local function sameMap(a, b) return a and b and a:lower():match("levels/([^/]+)") == b:lower():match("levels/([^/]+)") end

local function shareAll()
  for _, name in ipairs(scenetree.findClassObjects("BeamNGVehicle") or {}) do
    local veh = scenetree.findObject(name)
    if veh and not owner[veh:getID()] then soon[veh:getID()] = clock + 0.5 end
  end
end
local dropTags
-- A map puts every player on the same spot. Each friend gets a place of their own, in rows of
-- three behind the host, before anyone's car appears.
local arriving, fresh, noMap = nil, false, nil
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
  local to, rot = T.lineUp(p, f, lobby.pid)
  spawn.safeTeleport(veh, to, rot, nil, nil, false, nil, true)
  return true
end
local offMenu, offMenuAt, told = 0, nil, false
-- Convoy in the game's own radial menu, only while in a lobby.
local function radial()
  local q = core_quickAccess
  if not q or not q.addEntry then return end
  if q.setSlowMoFactor then q.setSlowMoFactor(1) end   -- its slow motion would leave your car behind everyone else's
  q.addEntry({ level = '/root/sandbox/', uniqueID = 'convoy', generator = function(entries)
    if lobby then table.insert(entries, { title = 'Online', icon = 'peopleOutline', ['goto'] = '/root/sandbox/convoy/', uniqueID = 'convoy', ignoreAsRecentAction = true }) end
  end })
  T.radial(q)
end
local function enter()
  arriving, ready = nil, true
  offMenu = fresh and clock + 6 or 0
  -- The Esc menu the map was picked in, or the big map, would still be open here.
  if fresh or lobby.pid ~= 0 then be:queueJS([[if(/^#\/(pause|bigmap)/.test(location.hash))bngApi.engineLua("guihooks.trigger('ChangeState',{state='play'})")]]) end
  pcall(radial)
  if not told then told = true overlay('chat', { text = 'Press Esc and pick Online for players, chat and maps.' }) end
  if gameplay_traffic then
    if lobby.pid == 0 and lobby.traffic > 0 then gameplay_traffic.setupTraffic(lobby.traffic, { activeAmount = lobby.traffic, simpleVehs = true })
    else gameplay_traffic.deleteVehicles() end
  end
  send({ t = "ready", map = lobby.map })
  T.begin()
  shareAll()
  -- Making a car stops the game for a moment, so they arrive one by one.
  local at = clock
  for _, o in pairs(others) do at = at + 0.35 o.again = at end
end

function handle.session(m)
  H.reset()
  T.reset()
  later, lastMine = {}, nil
  stopWatching()
  clearOthers()
  mine, soon, names, lag, ready = {}, {}, {}, {}, false
  lobby = { pid = m.pid, map = m.map, maxCars = m.maxCars, udp = m.udp, gen = m.gen, traffic = m.traffic or 0, w = 0 }
  hitches, envSent, driving = {}, nil, {}
  for _, mod in ipairs(m.mods or {}) do
    if type(mod) == "string" then
      if not core_modmanager.getMods()[mod] then pcall(core_modmanager.workOffChangedMod, "/mods/" .. mod .. ".zip", "added") end
      pcall(core_modmanager.activateMod, mod)
    end
  end
  if not FS:fileExists(m.map) then
    send({ t = "nomap", map = m.map })
    noMap = m.gen
    lobby = nil
    return
  end
  if sameMap(getMissionFilename(), m.map) and worldReadyState == 2 then arriving, fresh = clock, false
  else arriving, fresh = nil, true overlay('load', {}) freeroam_freeroam.startFreeroam(m.map) end
end
-- The app is still waiting for this game. Answer again, or say that the lobby is not known here.
function handle.there(m)
  if not lobby then if noMap ~= m.gen then send({ t = "lost", g = m.gen }) end return end
  if lobby.gen ~= m.gen then return end
  if ready then return send({ t = "ready", map = lobby.map }) end
  if not arriving and worldReadyState == 2 and sameMap(getMissionFilename(), lobby.map) then arriving, fresh = clock, true end
end
function handle.finish() M.leave() end
function handle.prefs(m)
  local t = m.tags or {}
  hold.on, hold.size, hold.far = t.on ~= false, tonumber(t.size) or 1, tonumber(t.far) or 400
  hold.style = ({ 1, 2, 3 })[tonumber(t.style)] or 2
end
function handle.names(m)
  names = {}
  for _, p in ipairs(m.list or {}) do names[p.pid] = tostring(p.name) end
end
-- The game also notes how a part was picked and what else would fit. That does not make it another car.
local NOTES = { decisionMethod = true, suitablePartNames = true, unsuitablePartNames = true }
local function alike(a, b)
  if type(a) ~= "table" or type(b) ~= "table" then return a == b or type(a) == "number" and type(b) == "number" and math.abs(a - b) < 1e-6 end
  for k, x in pairs(a) do if not NOTES[k] and not alike(x, b[k]) then return false end end
  for k in pairs(b) do if a[k] == nil and not NOTES[k] then return false end end
  return true
end
local function sameCar(a, b)
  if a.model ~= b.model or type(a.config) ~= "table" or type(b.config) ~= "table" then return false end
  for _, k in ipairs({ "partsTree", "parts", "vars", "mainPartName" }) do if not alike(a.config[k], b.config[k]) then return false end end
  return true
end
-- Making a car stops the game for most of a second. That is hardly noticed at walking pace and awful in a fast corner.
local function busyDriving()
  local veh = getPlayerVehicle(0)
  return veh ~= nil and veh:getVelocity():length() > 12
end
function handle.car(m)
  local k = key(m.pid, m.slot)
  local was = others[k]
  local veh = was and was.vid and getObjectByID(was.vid)
  local o = { pid = m.pid, slot = m.slot, spec = m.spec, damage = { b = {}, l = {} } }
  others[k] = o
  local same = veh and not was.old and sameCar(was.spec, m.spec)
  log("I", "convoy", string.format("car %s, %s: %s", k, tostring(m.spec.model), same and "the same again" or veh and "changed" or "new"))
  if not veh then o.again = clock return end
  o.vid = was.vid
  if was.asleep then veh:setActive(1) end
  if same then
    -- The same car again: the one that is here gets repaired and moved, and nobody's game stops.
    repair(o, m.spec.pose)
    if type(m.spec.plate) == "string" and m.spec.plate ~= was.spec.plate then pcall(core_vehicles.setPlateText, m.spec.plate:sub(1, 20), o.vid) end
    veh:queueLuaCommand(string.format("convoyCar.start('theirs', %d, %d, %d) convoyCar.lag(%f)", lobby.udp, o.pid, o.slot, lag[o.pid] or 0))
    handle.paint({ pid = m.pid, slot = m.slot, paints = m.spec.config.paints })
    return
  end
  -- A changed car: the old one stays until the friend is done choosing parts.
  o.old, o.changed = true, clock
  o.again = clock + (was.changed and clock - was.changed < 8 and 2.5 or 0.5)
end
function handle.gone(m) log("I", "convoy", "car " .. key(m.pid, m.slot) .. " is gone") removeCopy(key(m.pid, m.slot), true) end
function handle.left(m) for k, o in pairs(shallowcopy(others)) do if o.pid == m.pid then removeCopy(k, true) end end T.left(m.pid) end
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
  if veh and not o.old then passDamage(veh, m.b or {}, m.l or {}) end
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
function handle.drive(m) driving[m.pid] = m.slot end
function handle.mark(m) T.marked(m) end
function handle.ask(m) T.asked(m) end
function handle.answer(m) T.answered(m) end
function handle.ride(m) T.rides(m) end
function handle.chase(m) H.told(m) end
function handle.blips(m) H.blips(m) end
function handle.arrest(m) H.arrest(m) end
function handle.invite(m) T.invited(m) end
-- Two players trade cars. Both cars stay where they are, dents and all; only who drives them changes.
function handle.swap(m)
  local me = lobby.pid
  local va, vb = vidOf(m.a[1], m.a[2]), vidOf(m.b[1], m.b[2])
  local ka, kb = key(m.a[1], m.a[2]), key(m.b[1], m.b[2])
  local oa, ob = others[ka], others[kb]
  local part = m.a[1] == me or m.b[1] == me
  if part then T.leaveRide() stopWatching() lobby.w = m.w end
  others[ka], others[kb] = nil, nil
  local function give(vid, o, pid, slot)
    local veh = vid and getObjectByID(vid)
    if vid then T.freeSeats(vid) owner[vid], mine[vid], soon[vid] = nil, nil, nil end
    if pid == me then
      if not veh then return end
      mine[vid] = { slot = slot, paint = jsonEncode(paintOf(vid) or {}) }
      veh.playerUsable = true
      if o and o.asleep then veh:setActive(1) end
      veh:queueLuaCommand(string.format("convoyCar.start('mine', %d, %d, %d, %d)", lobby.udp, pid, slot, m.w))
      be:enterVehicle(0, veh)
      return
    end
    if not o then   -- the car I gave away
      local c = m.car
      local d = { b = {}, l = {} }
      for _, cid in ipairs(c.b or {}) do d.b[cid] = true end
      for i = 1, #(c.l or {}) - 1, 2 do d.l[c.l[i]] = c.l[i + 1] end
      o = { spec = c.spec, damage = d, parts = c.parts and { d = c.parts.d or {}, h = c.parts.h or {} } or nil, vid = vid }
    end
    o.pid, o.slot, o.open = pid, slot, nil
    others[key(pid, slot)] = o
    if veh then
      owner[vid] = key(pid, slot)
      veh.playerUsable = false
      veh:queueLuaCommand(string.format("convoyCar.start('theirs', %d, %d, %d, %d) convoyCar.lag(%f)", lobby.udp, pid, slot, m.w, lag[pid] or 0))
    end
  end
  give(va, oa, m.b[1], m.b[2])
  give(vb, ob, m.a[1], m.a[2])
  driving[m.a[1]], driving[m.b[1]] = m.a[2], m.b[2]
  T.swapped(m.a[1], m.b[1])
end
function handle.say(m) overlay('chat', { text = tostring(m.text) }) end
function handle.chat(m) overlay('chat', { name = names[m.pid] or 'Friend', pid = m.pid, text = tostring(m.text), mine = lobby and m.pid == lobby.pid }) end
function handle.parts(m)
  local o = others[key(m.pid, m.slot)]
  if not o then return end
  o.parts = o.parts or { d = {}, h = {} }
  for k, s in pairs(m.d or {}) do o.parts.d[k] = s end
  for k, x in pairs(m.h or {}) do o.parts.h[k] = x end
  local veh = o.vid and not o.old and getObjectByID(o.vid)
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
  if lobby and lobby.pid ~= 0 then W.hear(m.env) end
  W.take(s)
  core_environment.setState(s, 1)
end
local function shareEnv()
  if lobby.pid ~= 0 then return end
  local now = core_environment.getState()
  if not now then return end
  W.give(now)
  local s, other = { play = now.play == true or now.play == 1 }, ""
  for _, k in ipairs(ENV) do s[k] = tonumber(now[k]) if k ~= "time" then other = other .. tostring(s[k]) end end
  W.share(s)
  other = other .. s.rain .. s.live
  local jumped = not envSent or math.abs((s.time or 0) - (envSent.time or 0)) > 0.004
  if other .. tostring(s.play) ~= (envSent and envSent.other) or (not s.play and jumped) or clock > envAt then
    envAt = clock + 15
    send({ t = "env", env = s })
    envSent = { time = s.time, other = other .. tostring(s.play) }
  end
end

-- Cars far away are put to sleep, which keeps big lobbies fast. When the game struggles, that starts
-- closer by; when it runs well again, further out. Never closer than you would notice.
local FAR_MOST, FAR_LEAST = 700, 300
local sleepAt, frame = FAR_MOST, 1 / 60
local function eye()
  local o = watch and others[watch.key]
  if o then
    local veh = o.vid and not o.asleep and getObjectByID(o.vid)
    if veh then return veh:getPosition() end
    if o.at then return vec3(o.at[1], o.at[2], o.at[3]) end
  end
  local v = getPlayerVehicle(0)
  return v and v:getPosition() or core_camera.getPosition()
end
local function wake(o, p)
  local veh = o.vid and getObjectByID(o.vid)
  p = p or o.at
  if not veh or not o.asleep then return end
  o.asleep = nil
  veh:setActive(1)
  if p then o.spec.pose[1], o.spec.pose[2], o.spec.pose[3] = p[1], p[2], p[3] + 0.3 end
  repair(o, o.spec.pose)
  sendDamage(veh, o)
end
function handle.far(m)
  if not ready then return end
  if frame > 1 / 26 then sleepAt = math.max(FAR_LEAST, sleepAt - 60) elseif frame < 1 / 45 then sleepAt = math.min(FAR_MOST, sleepAt + 20) end
  local me = eye()
  for k, p in pairs(m.at or {}) do
    local o = others[k]
    local veh = o and o.vid and getObjectByID(o.vid)
    if veh then
      local d = me:distance(vec3(p[1], p[2], p[3]))
      if d > sleepAt and not o.asleep then o.asleep = true veh:setActive(0)
      elseif d < sleepAt - 120 and o.asleep then
        wake(o, p)
      end
      o.at = p
    end
  end
end

-- ---------------------------------------------------------------- watching a friend
-- The game's free camera, steered from here. Your own car stays parked where you left it.
local VIEWS = { "Chase", "Trackside", "Roof", "Circle" }
local PARKED = { "accelerate", "brake", "accelerate_brake", "steer_left", "steer_right", "steering", "clutch", "parkingbrake", "parkingbrake_toggle", "toggleCamera", "switch_next_vehicle", "switch_previous_vehicle", "switch_camera_next", "switch_camera_prev" }
local padMenu
local function carOf(pid)
  local best
  for k, o in pairs(others) do
    if o.pid == pid and o.slot < EXTRA or o.pid == pid and o.slot == WALK then
      if driving[pid] == o.slot then return k end
      if not best or o.slot < others[best].slot then best = k end
    end
  end
  return best
end
local function watchable()
  local list, seen = {}, {}
  for _, o in pairs(others) do if not seen[o.pid] and carOf(o.pid) then seen[o.pid] = true list[#list + 1] = o.pid end end
  table.sort(list)
  return list
end
local function showWatch() overlay('watch', watch and { on = true, pid = watch.pid, name = names[watch.pid] or 'Friend', view = VIEWS[watch.view], many = #watchable() > 1 } or { on = false }) end
-- Without the game's list of free camera keys, which do nothing here.
local function freeCamera()
  commands.setFreeCamera()
  guihooks.trigger('Message', { category = 'cameramode', clear = true })
end
local function startWatching(pid)
  if not lobby or not ready or not carOf(pid) then return ui_message("That friend has no car on the map yet.", 4, "convoy") end
  local old = watch
  watch = { pid = pid, key = carOf(pid), view = old and old.view or 1, turn = 0, gone = 0, fov = old and old.fov or core_camera.getFovDeg() }
  if not old then
    core_input_actionFilter.setGroup('convoyWatch', PARKED)
    core_input_actionFilter.addAction(0, 'convoyWatch', true)
    local veh = getPlayerVehicle(0)
    if veh then veh:queueLuaCommand("input.event('throttle', 0, 1) input.event('brake', 0, 1) input.event('parkingbrake', 1, 1)") end
    freeCamera()
  end
  send({ t = 'watch', pid = pid })
  showWatch()
end
function M.watchFirst() local list = watchable() if list[1] ~= nil then startWatching(list[1]) end end
stopWatching = function()
  if not watch then return end
  local fov = watch.fov
  watch = nil
  core_input_actionFilter.addAction(0, 'convoyWatch', false)
  if commands.isFreeCamera() then core_camera.setFOV(0, fov) commands.setGameCamera() end
  local veh = getPlayerVehicle(0)
  if veh then veh:queueLuaCommand("input.event('parkingbrake', 0, 1)") end
  if lobby then send({ t = 'watch' }) end
  if padMenu then padMenu(false) end
  showWatch()
end
local function watchStep(what)
  if not watch then return end
  if what == 'view' then watch.view = watch.view % #VIEWS + 1 watch.spot, watch.heading = nil, nil return showWatch() end
  local list, at = watchable(), 1
  for i, pid in ipairs(list) do if pid == watch.pid then at = i end end
  if #list > 0 then startWatching(list[(at - 1 + (what == 'back' and -1 or 1)) % #list + 1]) end
end

local UP = vec3(0, 0, 1)
local function lookFrom(from, at, fov)
  local dir = at - from
  dir:normalize()
  local q = quatFromDir(dir, UP)
  return from, q, fov
end
-- Pulls the camera in when a wall or hill is in the way.
local function clear(at, from)
  local d = from - at
  local l = d:length()
  d:normalize()
  local hit = castRayStatic(at, d, l + 0.4)
  return hit < l + 0.4 and at + d * math.max(1, hit - 0.4) or from
end
local function pickSpot(watch, at, vel)
  local s = vel:length()
  local go = s > 3 and vel / s or vec3(1, 0, 0)
  go.z = 0
  go:normalize()
  local side = vec3(go.y, -go.x, 0)
  -- Try a few places beside the road ahead, and take the first with a free view of the car.
  for i = 0, 7 do
    local p = at + go * (18 + math.min(60, s * 1.5) - i * 4) + side * ((i % 2 == 0 and 1 or -1) * (watch.side or 1) * (8 + i))
    local z = be:getSurfaceHeightBelow(vec3(p.x, p.y, p.z + 6))
    if z > -1e6 and math.abs(z - at.z) < 15 then
      p.z = z + 2.2
      local d = at - p
      local l = d:length()
      d:normalize()
      if castRayStatic(p, d, l) > l - 2 then watch.side = -(watch.side or 1) return p end
    end
  end
  return at - go * 12 + UP * 4
end
local film = nil   -- the same camera, following a car in a replay
local shoot
local function watchCamera(dt)
  if not watch or film then return end
  if not commands.isFreeCamera() then return stopWatching() end  -- the player picked another camera
  watch.key = carOf(watch.pid)
  local o = watch.key and others[watch.key]
  local veh = o and o.vid and getObjectByID(o.vid)
  if not veh or o.asleep then
    watch.gone = watch.gone + dt
    if watch.gone > (o and 12 or 4) then stopWatching() end
    return
  end
  watch.gone = 0
  if clock > (watch.told or 0) then watch.told = clock + 0.2 be:queueJS('window.convoyUi&&window.convoyUi("speed",' .. math.floor(veh:getVelocity():length() * 3.6 + 0.5) .. ')') end
  shoot(watch, veh, o.vid, veh:getVelocity(), dt)
end
shoot = function(watch, veh, vid, vel, dt)
  local dir, up = vec3(veh:getDirectionVector()), vec3(veh:getDirectionVectorUp())
  local half, at = 2.3, vec3(veh:getPosition())
  if be:getObjectOOBBIsInitialized(vid) then
    at:set(be:getObjectOOBBCenterXYZ(vid))
    local x, y, z = be:getObjectOOBBHalfExtentsXYZ(vid)
    half = math.max(x, y, z)
    watch.roof = math.min(x, y, z)
  end
  local view, from, q, fov = VIEWS[watch.view], nil, nil, 60
  if view == "Chase" or view == "Circle" then
    local want = vec3(dir.x, dir.y, 0)
    if vel:length() > 4 and vel:dot(dir) > 0 then want = vec3(vel.x, vel.y, 0) end
    if want:length() < 0.1 then want = watch.heading or vec3(0, 1, 0) end
    want:normalize()
    if view == "Circle" then
      watch.turn = watch.turn + dt * 0.25
      want = vec3(math.sin(watch.turn), math.cos(watch.turn), 0)
      watch.heading = want
    else
      local h = watch.heading or want
      watch.heading = h + (want - h) * math.min(1, dt * 4)
      if watch.heading:length() < 0.1 then watch.heading = want end
      watch.heading:normalize()
    end
    local target = at + UP * 0.5
    from, q = lookFrom(clear(target, at - watch.heading * (half * 2.1 + 1.8) + UP * (half * 0.55 + 0.9)), target)
  elseif view == "Roof" then
    from = at + up * ((watch.roof or 0.8) + 0.35) - dir * 0.2
    q = quatFromDir(dir, up)
    fov = 75
  else
    local d = watch.spot and watch.spot:distance(at)
    if d then
      local to = at - watch.spot
      watch.blocked = castRayStatic(watch.spot, to / math.max(d, 0.1), d) < d - 2.5 and (watch.blocked or 0) + dt or 0
    end
    if not d or d > 95 or d > 45 and (at - watch.spot):dot(vel) > 0 or watch.blocked > 0.6 then watch.spot, watch.blocked = pickSpot(watch, at, vel), 0 end
    d = math.max(3, watch.spot:distance(at))
    from, q = lookFrom(watch.spot, at)
    fov = math.max(10, math.min(65, math.deg(2 * math.atan(half * 1.9 / d))))
  end
  core_camera.setFOV(0, fov)
  core_camera.setPosRot(0, from.x, from.y, from.z, q.x, q.y, q.z, q.w)
  -- The camera was already placed for this frame, so move it along with the car right away.
  if setCameraPosRotFovNearClipC then setCameraPosRotFovNearClipC(from.x, from.y, from.z, q.x, q.y, q.z, q.w, fov, 0.1) end
end

local function cinema(vid, view)
  if not vid then
    if film then
      local fov = film.fov
      film = nil
      if commands.isFreeCamera() then core_camera.setFOV(0, fov) commands.setGameCamera() end
    end
    return
  end
  if not film then film = { fov = core_camera.getFovDeg() } freeCamera() end
  film.vid, film.view, film.turn, film.spot, film.heading, film.last = vid, view, film.turn or 0, nil, nil, nil
end
local function filmCamera(dt)
  local veh = getObjectByID(film.vid)
  if not veh then return end
  if not commands.isFreeCamera() then return end   -- the player picked a camera of their own; leave it
  -- A recorded car reports no speed, so it is taken from how it moves.
  local p = vec3(veh:getPosition())
  film.vel = film.vel or vec3()
  if film.last and dt > 0 and film.last:distance(p) < 8 then film.vel = film.vel + ((p - film.last) / dt - film.vel) * math.min(1, dt * 8) end
  film.last = p
  shoot(film, veh, film.vid, film.vel, dt)
end

-- ---------------------------------------------------------------- quick buttons on the Convoy screen
local quick = {}
local function facing(veh) return quatFromDir(vec3(veh:getDirectionVector()):z0():normalized(), UP) end
function quick.repair(veh) spawn.safeTeleport(veh, veh:getPosition(), facing(veh), nil, nil, nil, nil, true) end
function quick.flip(veh) spawn.safeTeleport(veh, veh:getPosition(), facing(veh), nil, nil, nil, nil, false) end
function quick.road(veh) spawn.teleportToLastRoad(veh, { resetVehicle = false }) end
function quick.cars() core_vehicles.openSelectorUI() end
-- The host's sky is everyone's sky, see shareEnv.
local TIMES = { morning = 0.79, noon = 0, sunset = 0.235, night = 0.5 }
local function sky(change)
  local now = lobby.pid == 0 and core_environment.getState()
  if now then change(now) W.take(now) core_environment.setState(now) end
end
function quick.time(_, v) if TIMES[v] then sky(function(now) now.time, now.play = TIMES[v], false end) end end
function quick.weather(_, v) M.weather(v) end

-- ---------------------------------------------------------------- the menu and chat inside the game
local shown, overlayAt = {}, 0
-- Everything is percent-encoded, so text from other players can never act as code.
local function encode(t) return (jsonEncode(t):gsub("[^%w%-_%.]", function(c) return string.format("%%%02X", c:byte()) end)) end
overlay = function(kind, data)
  if kind ~= 'chat' and kind ~= 'call' and kind ~= 'blips' and kind ~= 'arrest' and kind ~= 'roads' and kind ~= 'open' and kind ~= 'link' and kind ~= 'load' then shown[kind] = data end
  be:queueJS(string.format("window.convoyUi&&window.convoyUi('%s',JSON.parse(decodeURIComponent('%s')))", kind, encode(data)))
end
local function keepOverlay()
  be:queueJS("if(!window.convoyUi&&!document.getElementById('convoyScript')){for(const f of ['overlay','chase']){var s=document.createElement('script');s.async=false;if(f=='overlay')s.id='convoyScript';s.src='/ui/convoy/'+f+'.js';document.head.appendChild(s)}}")
end
function M.mark() if lobby and ready then T.mark() end end
function M.here() if lobby and ready then T.here() end end
function M.replay() if lobby and ready then T.replay() end end
function M.menu() overlay('open', { what = 'menu' }) end
function M.chat() if lobby then overlay('open', { what = 'chat' }) end end
-- What the player did in the menu.
-- The Convoy screen can be used with a controller, also where the game itself has no menu open.
local PAD = { "menu_item_up", "menu_item_down", "menu_item_left", "menu_item_right", "menu_item_select", "menu_item_back", "menu_item_focus_ud", "menu_item_focus_lr" }
local padWas
padMenu = function(on)
  local b, prefix = core_input_bindings, core_input_actions and core_input_actions.menuIndependentPrefix
  if not b or not b.setMenuActionsEnabled or not prefix or on == (padWas ~= nil) then return end
  local want = padWas
  if on then
    want, padWas = {}, {}
    for _, name in ipairs(PAD) do
      local map = scenetree[prefix .. name .. "ActionMap"]
      if map and not map.enabled then want[name], padWas[name] = true, false end
    end
  else padWas = nil end
  if next(want) then b.setMenuActionsEnabled(want) end
end
function M.ui(text)
  text = tostring(text):gsub("%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end)
  local m = jsonDecode(text)
  if type(m) ~= "table" then return end
  if m.t == "hello" then
    overlay("link", { up = trusted })
    if trusted then outbuf[#outbuf + 1] = '{"t":"screen","open":false}\n' end
  end
  if (m.t == "screen" and not m.native) or m.t == "pad" then local ok, why = pcall(padMenu, m.open) if not ok then log("E", "convoy", tostring(why)) end end
  if m.t == "call" or m.t == "screen" then
    -- Passed on as it came: Lua cannot tell an empty list from an empty object.
    if conn and trusted then outbuf[#outbuf + 1] = text:gsub("[\r\n]", " ") .. "\n" end
    return
  end
  if not lobby then return end
  if m.t == "hello" then for k, d in pairs(shown) do overlay(k, d) end H.uiReloaded() return end
  if T.viewing() and m.t ~= "chat" then T.stopReplay() end
  if m.t == "act" then if ready then T.act(m) end return end
  if H.busy() and (m.t == "goto" or m.t == "watch" or (m.t == "quick" and m.what ~= "time" and m.what ~= "weather")) then return ui_message("That has to wait until the chase is over.", 5, "convoychase", "timer") end
  if m.t == "goto" then
    if type(m.pid) ~= "number" then return end
    T.leaveRide()
    stopWatching()
    local k = carOf(m.pid)
    local o, veh = k and others[k], getPlayerVehicle(0)
    local to = o and o.vid and getObjectByID(o.vid)
    local p = o and (o.asleep and o.at and vec3(o.at[1], o.at[2], o.at[3]) or to and to:getPosition())
    if veh and p then spawn.safeTeleport(veh, p + vec3(4, 0, 0.5), nil, nil, nil, nil, nil, false) end
    return
  end
  if m.t == "watch" then
    if type(m.pid) == "number" then return startWatching(m.pid) end
    if m.step == "stop" then return stopWatching() end
    return watchStep(m.step)
  end
  if m.t == "quick" then
    local veh = getPlayerVehicle(0)
    if quick[m.what] and ready and (veh or m.what == "cars") then
      if m.what ~= "time" and m.what ~= "weather" then stopWatching() end
      quick[m.what](veh, m.value)
    end
    return
  end
  if m.t == "chat" then send(m) end
end
function handle.report() for _, t in ipairs({ mine, owner }) do for vid in pairs(t) do
  local veh = getObjectByID(vid)
  if veh then veh:queueLuaCommand("if convoyCar then convoyCar.report() end") end
end end end

function M.leave()
  if lobby then W.reset() end
  H.reset()
  T.reset()
  later, lastMine = {}, nil
  stopWatching()
  hitches = {}
  overlay('off', {})
  shown = {}
  clearOthers()
  if dropTags then dropTags() end
  if core_quickAccess and core_quickAccess.resetSlowMoFactor then core_quickAccess.resetSlowMoFactor() end
  for vid in pairs(mine) do
    local veh = getObjectByID(vid)
    if veh then veh:queueLuaCommand("if convoyCar then convoyCar.stop() end") end
  end
  lobby, ready, arriving, mine, soon = nil, false, nil, {}, {}
end

-- ---------------------------------------------------------------- game events
function M.onVehicleSpawned(vid)
  if makingCopy or not lobby or gone[vid] then return end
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
  T.carsChanged()
  local k = owner[vid]
  if k then -- deleted by the player: bring it back, the friend is still driving it
    owner[vid] = nil
    if others[k] then others[k].vid = nil others[k].again = clock + 1.5 end
  end
end
function M.onVehicleResetted(vid)
  local m = mine[vid]
  local veh = getObjectByID(vid)
  if m and veh then send({ t = "reset", slot = m.slot, pose = pose(veh) }) end
end
function M.onVehicleActiveChanged(vid, active)
  local veh = getObjectByID(vid)
  if not lobby or not ready or not veh or owner[vid] or veh:getJBeamFilename() ~= "unicycle" then return end
  if active then soon[vid] = clock + 0.2
  elseif mine[vid] then send({ t = "gone", slot = mine[vid].slot }) mine[vid] = nil end
end
function M.onVehicleSwitched(_, vid)
  if not lobby then return end
  if mine[vid] then send({ t = "drive", slot = mine[vid].slot }) if mine[vid].slot < EXTRA then lastMine = vid end end
  T.switched(vid)
end
function M.onMissionInfoChangedState(...) T.onMissionInfoChangedState(...) end
function M.onDrawOnMinimap() if lobby and ready then T.onDrawOnMinimap() end end
function M.onBigmapBuildGroupData(groups) if lobby and ready then T.onBigmapBuildGroupData(groups) end end
function M.onBigmapBuildCustomGroupStructures(tabs) if lobby and ready then T.onBigmapBuildCustomGroupStructures(tabs) end end
function M.onGetRawPoiListForLevel(level, list) if lobby and ready then T.onGetRawPoiListForLevel(level, list) end end
function M.onResolveVehiclePresenceMode(q) T.onResolveVehiclePresenceMode(q) end
function M.onWorldReadyState(state)
  if state == 2 and lobby and not ready then
    if sameMap(getMissionFilename(), lobby.map) then arriving, fresh = clock, true end
  end
end
function M.onClientEndMission()
  H.mapGone()
  W.reset(true)
  H.reset()
  T.reset()
  later = {}
  stopWatching()
  mine, soon, owner, gone, arriving = {}, {}, {}, {}, nil
  if dropTags then dropTags() end
  for _, o in pairs(others) do o.vid = nil end
  if ready then
    ready = false
    send({ t = "away" })
  end
end

-- ---------------------------------------------------------------- name tags
-- Drawn once as a sharp picture by the engine, then only moved, so they cost almost nothing.
-- Every player keeps one colour, the same in the game, in the menu and in the app.
local COLORS = { [0] = "#ff6600", "#5ab4ff", "#ff7d6b", "#69d58c", "#c79bff", "#f7c843", "#55d6d0", "#ff8fc7" }
local tags, tagsAt, drawer = {}, 0, nil
local spot, camPos = vec3(), vec3()
local function tagDrawer()
  local live = scenetree and scenetree.convoyNameTags
  if live then drawer = live return live end
  drawer, tags = nil, {}
  if not (WorldBillboardRenderer and scenetree and scenetree.MissionGroup) then return end
  live = WorldBillboardRenderer()
  if not live then return end
  live:registerObject("convoyNameTags")
  scenetree.MissionGroup:addObject(live)
  drawer = live
  return live
end
local function clearTags()
  local r = scenetree and scenetree.convoyNameTags
  if r then for _, t in pairs(tags) do pcall(function() r:destroy(t.id) end) end end
  tags = {}
end
dropTags = clearTags
-- Three looks to choose from, all with the game's heading font. `high` is how tall it is next to a plain line of text.
local FONT = "ui/common/Overpass/static/Overpass-ExtraBoldItalic.ttf"
local function wideOf(text, size)
  local w = 0
  for c in text:gmatch("[^\128-\191][\128-\191]*") do
    w = w + (c:find("^[ijltfrI%.,:;'!| ]") and 0.36 or c:find("^[mwMW@]") and 0.95 or c:find("^[%u%d]") and 0.68 or #c > 2 and 1 or 0.6)
  end
  return math.ceil(w * size) + 10
end
-- A box that leans like the ones in the game's menus.
local function leaning(w, h, by) return string.format("M %d 0 L %d 0 L %d %d L 0 %d Z", by, w, w - by, h, h) end
local SOFT = { color = "#000000e0", blur = 9, dy = 2 }
local LOOKS = {
  -- only the name, with a line in the player's colour
  { high = 1, make = function(text, wide, color)
    wide = math.max(wide, 90)
    return { wide + 40, 104 }, {
      { type = "text", text = text, font = FONT, fontSize = 62, color = "#ffffff", fit = "shrink", textAlign = "center", shadow = SOFT, style = { position = "absolute", left = 20, top = 8, width = wide, height = 72 } },
      { type = "path", path = leaning(wide, 9, 3), color = color, shadow = SOFT, style = { position = "absolute", left = 20, top = 82, width = wide, height = 9 } },
    }
  end },
  -- like a heading in the game's menus
  { high = 1, make = function(text, wide, color)
    local plate = wide + 76
    return { plate + 24, 104 }, {
      { type = "path", path = leaning(plate, 80, 20), color = "#0b0f16d9", shadow = { color = "#00000080", blur = 8, dy = 2 }, style = { position = "absolute", left = 12, top = 10, width = plate, height = 80 } },
      { type = "path", path = leaning(38, 80, 20), color = color, style = { position = "absolute", left = 12, top = 10, width = 38, height = 80 } },
      { type = "text", text = text, font = FONT, fontSize = 56, color = "#ffffff", fit = "shrink", textAlign = "left", style = { position = "absolute", left = 62, top = 20, width = wide, height = 66 } },
    }
  end },
  -- a pin that points at the car, with the name above it
  { high = 1.75, make = function(text, wide, color, name)
    local w = math.max(wide, 100) + 30
    return { w, 182 }, {
      { type = "text", text = text, font = FONT, fontSize = 56, color = "#ffffff", fit = "shrink", textAlign = "center", shadow = SOFT, style = { position = "absolute", left = 15, top = 4, width = w - 30, height = 66 } },
      { type = "path", path = "M 40 0 C 62 0 80 18 80 40 C 80 62 62 70 40 98 C 18 70 0 62 0 40 C 0 18 18 0 40 0 Z", color = color, stroke = "#ffffff", strokeWidth = 5, shadow = { color = "#00000090", blur = 8, dy = 2 }, style = { position = "absolute", left = w / 2 - 40, top = 76, width = 80, height = 98 } },
      { type = "text", text = name:match("^[^\128-\191][\128-\191]*"):upper(), font = FONT, fontSize = 54, color = "#0f0f0f", fit = "shrink", textAlign = "center", style = { position = "absolute", left = w / 2 - 34, top = 88, width = 64, height = 60 } },
    }
  end },
}
local function tagDesign(name, color, second)
  local look = LOOKS[hold.style]
  local size, children = look.make(second and "{name}  {distance}" or "{name}", math.min(700, wideOf(name .. (second and "  0000 m" or ""), 58)), color, name)
  return { name = "Convoy tag", type = "mptag", size = size, root = { children = children } }
end
local function tagFor(key, name, color, second)
  local t = tags[key]
  if not t or t.look ~= name .. color .. hold.style or not second ~= not t.second then
    local id = drawer:create(jsonEncode(tagDesign(name, color, second)), true)
    if not id or id == 0 then return t end
    if t then drawer:destroy(t.id) end
    t = { id = id, look = name .. color .. hold.style, show = t and t.show or 0, fresh = true }
    tags[key] = t
  end
  if t.fresh or (second ~= t.second and clock > t.at) then   -- the distance changes, but not every frame
    t.fresh, t.second, t.at = nil, second, clock + 0.5
    drawer:render(t.id, jsonEncode({ name = name, distance = second or "" }))
  end
  return t
end
local function topOf(veh, vid)
  if be:getObjectOOBBIsInitialized(vid) then
    local x, y, z = be:getObjectOOBBCenterXYZ(vid)
    local hx, hy, hz = be:getObjectOOBBHalfExtentsXYZ(vid)
    local _, _, a = be:getObjectOOBBAxisNormalizedXYZ(vid, 0)
    local _, _, b = be:getObjectOOBBAxisNormalizedXYZ(vid, 1)
    local _, _, c = be:getObjectOOBBAxisNormalizedXYZ(vid, 2)
    return x, y, z + math.min(math.abs(a) * hx + math.abs(b) * hy + math.abs(c) * hz, hz + 0.6)
  end
  local p = veh:getPosition()
  return p.x, p.y, p.z + 1.5
end
local function drawTags(dt)
  local r = tagDrawer()
  if not r then return end
  local hidden = not hold.on or photoModeOpen or film or (watch and VIEWS[watch.view] == "Roof")
  camPos:set(core_camera.getPositionXYZ())
  local seen = {}
  for vid, k in pairs(owner) do
    local o, veh = others[k], getObjectByID(vid)
    if o and veh and o.slot < EXTRA or o and o.slot == WALK and veh then
      local x, y, z = topOf(veh, vid)
      spot:set(x, y, z)
      local d = camPos:distance(spot)
      local t = tagFor(k, names[o.pid] or "Friend", COLORS[o.pid % 8])
      if t then
        seen[k] = true
        -- A parked spare car only shows its owner up close.
        local want = not hidden and not o.asleep and d < (driving[o.pid] and driving[o.pid] ~= o.slot and 20 or H.tagFar(o.pid) or hold.far) and 1 or 0
        t.show = t.show + (want - t.show) * math.min(1, dt * 10)
        -- The same size on the screen from 12 metres on, a little smaller in the far distance.
        local tall = LOOKS[hold.style].high * math.max(0.42, d * 0.05 * (1 - 0.35 * math.min(1, d / 400))) * hold.size * t.show
        spot.z = z + 0.22 + tall * 0.5
        r:update(t.id, spot, tall, t.show > 0.03)
      end
    end
  end
  for _, l in ipairs(T.labels()) do
    local t = tagFor(l.key, l.text, l.color, l.second)
    if t then
      seen[l.key] = true
      local tall = LOOKS[hold.style].high * math.max(0.42, l.d * 0.05) * hold.size
      spot:set(l.pos.x, l.pos.y, l.pos.z + 1.2 + tall)
      r:update(t.id, spot, tall, not photoModeOpen)
    end
  end
  for k, t in pairs(tags) do if not seen[k] then r:destroy(t.id) tags[k] = nil end end
end

function M.onUpdate(dt, simDt)
  clock = clock + (dt or 0)
  -- A map opened from the main menu leaves that menu on top of it, so step out of it.
  if offMenu > clock and clock - (offMenuAt or -9) > 0.5 then offMenuAt = clock be:queueJS([[if(/^#\/(menu|online)\/?$/.test(location.hash))bngApi.engineLua("guihooks.trigger('ChangeState',{state='play'})")]]) end
  frame = frame + ((dt or 0) - frame) * 0.02
  pump()
  if clock > overlayAt then overlayAt = clock + 2 keepOverlay() end
  if lobby and arriving and (park() or clock > arriving + 4) then enter() end
  T.update(dt or 0)
  W.update(dt or 0, simDt)
  if lobby and ready then H.update(dt or 0) end
  if next(gone) then sweep() end
  if not lobby or not ready then return end
  if T.viewing() then return drawTags(dt or 0) end
  for vid, at in pairs(shallowcopy(soon)) do if clock >= at then soon[vid] = nil announce(vid) end end
  for k, o in pairs(others) do
    if o.again and clock >= o.again and (clock > o.again + (o.old and 8 or 4) or not busyDriving()) then
      o.again = nil
      if o.old then
        local veh = getObjectByID(o.vid or -1)
        if veh then o.spec.pose = pose(veh) end
        o.old = nil
        removeCopy(k)
      end
      spawnCopy(k)
      break
    end
  end
  if clock > slowAt then
    slowAt = clock + 1.5
    shareEnv()
    for vid, m in pairs(mine) do
      local p = paintOf(vid)
      local s = jsonEncode(p or {})
      if s ~= m.paint then m.paint = s send({ t = "paint", slot = m.slot, paints = p }) end
    end
  end
  -- The Esc menu normally freezes the game. Friends are still driving, so here it does not.
  if simTimeAuthority and simTimeAuthority.getPause and simTimeAuthority.getPause() then simTimeAuthority.popPauseRequest('ui_pause_home_tab') end
  drawTags(dt or 0)
end
-- The game's own menu blur, behind the Convoy panel while it is open.
local blurWide = 0
function M.blur(wide) blurWide = math.max(0, math.min(1, tonumber(wide) or 0)) end
function M.onPreRender(dt)
  if film then filmCamera(dt or 0) elseif watch then watchCamera(dt or 0) end
  if blurWide > 0 then
    local fx = scenetree and scenetree.ScreenBlurFX
    if fx and fx.obj then fx.obj:addFrameBlurRect(0, 0, blurWide, 1, ColorF(1, 1, 1, 1)) end
  end
end

local parts = {
  lobby = function() return lobby end, ready = function() return ready end, names = function() return names end,
  others = function() return others end, owner = function() return owner end, mine = function() return mine end,
  driving = function(pid) return driving[pid] end, color = function(pid) return COLORS[pid % 8] end,
  chasing = function() return H and H.busy() end,
  key = key, carOf = carOf, vidOf = vidOf, configOf = configOf, send = send, overlay = function(...) overlay(...) end,
  whose = function(vid)
    if mine[vid] then return lobby.pid, mine[vid].slot end
    local o = owner[vid] and others[owner[vid]]
    if o then return o.pid, o.slot end
  end,
  -- The car I drive, or the one I left to walk or ride along.
  myCar = function()
    local now = be:getPlayerVehicleID(0)
    if mine[now] and mine[now].slot < EXTRA then return getObjectByID(now) end
    if lastMine and mine[lastMine] then return getObjectByID(lastMine) end
    for vid, m in pairs(mine) do if m.slot < EXTRA then return getObjectByID(vid) end end
  end,
  wake = wake, watch = startWatching, stopWatching = function() stopWatching() end,
  goTo = function(pid) M.ui(jsonEncode({ t = "goto", pid = pid })) end,
  menu = function() M.menu() end, chat = function() M.chat() end,
  recording = function() return lobby and ready and next(others) ~= nil end,
  cinema = cinema,
  release = function()
    local list = later
    later = {}
    for _, m in ipairs(list) do
      if not lobby then return end
      local ok, why = pcall(handle[m.t], m)
      if not ok then log("E", "convoy", tostring(m.t) .. ": " .. tostring(why)) end
    end
  end,
}
T = require("ge/extensions/convoyParts/together")(parts)
H = require("ge/extensions/convoyParts/chase")(parts, T)
W = require("ge/extensions/convoyParts/weather")(parts)
-- The weather slider, see Weather.vue. In a lobby the host picks for everyone.
function M.weather(x) if not lobby or lobby.pid == 0 then W.set(x) end end
function M.weatherNow() local v = W.view() v.locked = lobby ~= nil and lobby.pid ~= 0 return v end
function M.onInit() setExtensionUnloadMode(M, "manual") end
function M.onExtensionUnloaded() drop() end
function M.onExit() drop() end
function M.onUiReady() overlayAt = 0 end
return M
