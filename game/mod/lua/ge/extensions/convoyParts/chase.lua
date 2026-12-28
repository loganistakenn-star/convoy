-- Convoy: cops and runners. The host's app keeps the clock and decides arrests, see src/chase.js. This part lines the
-- cars up on a road, holds them until it is their turn, blocks what would be cheating, and feeds the radar on screen.
return function(C, T)
  local H = {}
  local UP = vec3(0, 0, 1)
  local clock = 0
  local s = nil            -- the newest word from the host
  local heardAt = 0
  local job = nil          -- getting ready: { step, at, n }
  local held = nil         -- the vehicle that may not move yet
  local own = nil          -- the car you had before the police car: { model, config }
  local blocked, mayRecover, hidden = false, nil, {}
  local seenN, seenPhase, seenRole = -1, 'idle', nil
  local function me() local l = C.lobby() return l and l.pid end
  local function live() return s and (s.phase == 'prep' or s.phase == 'count' or s.phase == 'head' or s.phase == 'go') end
  local function role(pid) return live() and s.roles[tostring(pid or me())] or nil end
  local function sound(name, loud) Engine.Audio.playOnce('AudioGui', name, { volume = loud or 1 }) end
  local function car() return C.myCar() end
  local function order(veh, code) if veh then veh:queueLuaCommand(code) end end
  function H.busy() return role() ~= nil end

  -- ---------------------------------------------------------------- what is allowed
  local RECOVER = { "recover_vehicle", "recover_vehicle_alt", "recover_to_last_road" }
  local function block(on)
    if on == blocked then return end
    blocked = on
    local f = core_input_actionFilter
    if on then
      f.setGroup('convoyChase', f.createActionTemplate({ "competitive", "walkingMode", "resetPhysics", "bigMap", "trackBuilder" }, RECOVER, { "toggleRadialMenuSandbox", "toggleRadialMenuFavorites", "toggleRadialMenuMulti" }))
      f.setGroup('convoyRecover', RECOVER)
    end
    f.addAction(0, 'convoyChase', on)
    if not on then f.addAction(0, 'convoyRecover', false) mayRecover = nil end
  end
  local function recover(ok)
    if ok == mayRecover or not blocked then return end
    mayRecover = ok
    core_input_actionFilter.addAction(0, 'convoyRecover', not ok)
  end
  -- The minimap would show the other side all the time. The radar is what finds them.
  local function hide()
    if not gameplay_walk then return end
    local want = {}
    if role() then for vid, k in pairs(C.owner()) do local o = C.others()[k] if o and role(o.pid) and role(o.pid) ~= role() then want[vid] = true end end end
    for vid in pairs(hidden) do if not want[vid] then gameplay_walk.removeVehicleFromBlacklist(vid) hidden[vid] = nil end end
    for vid in pairs(want) do if not hidden[vid] then gameplay_walk.addVehicleToBlacklist(vid) hidden[vid] = true end end
  end
  -- How far away a name tag may be read. The other side's only shows when they are right there.
  function H.tagFar(pid) local a, b = role(), role(pid) if a and b and a ~= b then return 45 end end
  function H.quiet(pid) return role() ~= nil and role(pid) ~= role() end

  -- The radar takes the place of the game's map for as long as the chase lasts. The map keeps its own place on the
  -- screen, only its drawing is swapped for nothing.
  local drew, covered = nil, false
  local function nothing() end
  local function radar(on)
    local m = ui_apps_minimap_minimap
    if not m or not on and not covered then return end
    covered = on
    if on and m.onUpdate and m.onUpdate ~= nothing then drew, m.onUpdate = m.onUpdate, nothing
    elseif not on and m.onUpdate == nothing then m.onUpdate, drew = drew, nil
    else return end
    extensions.hookUpdate("onUpdate")
  end

  -- ---------------------------------------------------------------- a place to start
  -- A straight, level, open piece of road, with room for everyone in pairs.
  local function ground(x, y, z)
    local d = castRayStatic(vec3(x, y, z + 3), -UP, 12)
    return d < 12 and z + 3 - d or nil
  end
  local function trail(nodes, a, b, length)
    local line, total = { nodes[a].pos, nodes[b].pos }, nodes[a].pos:distance(nodes[b].pos)
    local first = (nodes[b].pos - nodes[a].pos):normalized()
    local last, now, dir, seen = a, b, first, { [a] = true, [b] = true }
    while total < length do
      local best, turn, bestDir = nil, 0.9, nil
      for id, link in pairs(nodes[now].links) do
        local n = nodes[id]
        if n and not seen[id] and link.drivability >= 0.8 and n.radius >= 2.4 then
          local d = (n.pos - nodes[now].pos):normalized()
          if d:dot(dir) > turn and d:dot(first) > 0.82 then best, turn, bestDir = id, d:dot(dir), d end
        end
      end
      if not best then return end
      total = total + nodes[now].pos:distance(nodes[best].pos)
      line[#line + 1] = nodes[best].pos
      last, now, dir, seen[best] = now, best, bestDir, true
    end
    return line, total
  end
  local function along(line, at)
    for i = 1, #line - 1 do
      local l = line[i]:distance(line[i + 1])
      if at <= l or i == #line - 1 then local d = (line[i + 1] - line[i]):normalized() return line[i] + d * at, d end
      at = at - l
    end
  end
  local GAP, ROW, SIDE = 26, 8, 1.9
  local function lineOn(line, total, runs, cops, wide)
    local poses, front = {}, total - 45   -- open road ahead of the first runner
    local function put(n, from)
      for i = 0, n - 1 do
        local p, d = along(line, from - math.floor(i / 2) * ROW)
        local side = (n == 1 or not wide) and 0 or (i % 2 == 0 and -SIDE or SIDE)
        if not wide then p, d = along(line, from - i * ROW) end
        p = p + vec3(d.y, -d.x, 0):normalized() * side
        local z = ground(p.x, p.y, p.z)
        if not z or math.abs(z - p.z) > 1.5 or math.abs(d.z) > 0.12 then return false end
        local at = vec3(p.x, p.y, z + 1)
        if castRayStatic(at, UP, 5) < 5 or castRayStatic(at, d, 12) < 12 or castRayStatic(at, vec3(d.y, -d.x, 0), 1.6) < 1.6 or castRayStatic(at, vec3(-d.y, d.x, 0), 1.6) < 1.6 then return false end
        poses[#poses + 1] = { p.x, p.y, z, d.x, d.y, d.z, 0, 0, 1 }
      end
      return true
    end
    local rows = wide and math.ceil(runs / 2) or runs
    if put(runs, front) and put(cops, front - (rows - 1) * ROW - GAP) then return poses end
  end
  local function lengthFor(runs, cops, wide) return 45 + ((wide and math.ceil(runs / 2) or runs) + (wide and math.ceil(cops / 2) or cops)) * ROW + GAP end
  local function findSpot(runs, cops, random, by)
    local nodes = map.getMap().nodes or {}
    local function try(a, b)
      local wide = nodes[a].radius >= 3 and nodes[b].radius >= 3
      local line, total = trail(nodes, a, b, lengthFor(runs, cops, wide))
      return line and lineOn(line, total, runs, cops, wide)
    end
    if random then
      local ids = {}
      for id, n in pairs(nodes) do if n.radius >= 2.4 then ids[#ids + 1] = id end end
      for _ = 1, #ids > 1 and 400 or 0 do
        local a = ids[math.random(#ids)]
        for b, link in pairs(nodes[a].links) do
          if link.drivability >= 0.8 and nodes[b] and nodes[b].radius >= 2.4 then local poses = try(a, b) if poses then return poses end break end
        end
      end
    end
    -- Where the first runner is now, on the road there if it has one.
    local k = by ~= me() and C.carOf(by)
    local o = k and C.others()[k]
    local veh = o and o.vid and getObjectByID(o.vid) or car() or getPlayerVehicle(0)
    if not veh then return end
    local p, f = veh:getPosition(), veh:getDirectionVector()
    f = vec3(f.x, f.y, 0):normalized()
    local a, b, d = map.findClosestRoad(p)
    if a and b and d and d < 60 and nodes[a] and nodes[b] then
      if (nodes[b].pos - nodes[a].pos):dot(f) < 0 then a, b = b, a end
      local poses = try(a, b) or try(b, a)
      if poses then return poses end
    end
    local poses = {}
    local function put(n, back)
      for i = 0, n - 1 do
        local q = p - f * (back + math.floor(i / 2) * ROW) + vec3(f.y, -f.x, 0) * (n == 1 and 0 or (i % 2 == 0 and -SIDE or SIDE))
        poses[#poses + 1] = { q.x, q.y, ground(q.x, q.y, q.z) or q.z, f.x, f.y, 0, 0, 0, 1 }
      end
    end
    put(runs, 0)
    put(cops, (math.ceil(runs / 2) - 1) * ROW + GAP)
    return poses
  end
  H.findSpot = findSpot   -- the tests look at many places

  -- ---------------------------------------------------------------- holding, releasing, sirens
  local function hold() held = car() and car():getID() order(car(), "controller.setFreeze(1)") end
  local function release()
    local veh = held and getObjectByID(held)
    held = nil
    order(veh, "controller.setFreeze(0) input.event('parkingbrake',0,1)")
  end
  local function siren(on) order(car(), "electrics.set_lightbar_signal(" .. (on and 2 or 0) .. ")") end
  local POLICE = { model = "fullsize", config = "vehicles/fullsize/interceptor.pc" }
  local function change(model, config)
    local v = car()
    if v then return core_vehicles.replaceVehicle(model, { config = config }, v) end
    return core_vehicles.spawnNewVehicle(model, { config = config })
  end
  local function ownCar()
    local o = own
    own = nil
    if not o then return false end
    change(o.model, o.config)
    return true
  end
  local function policeCar()
    local v = car()
    if own and v and v:getJBeamFilename() == POLICE.model then return false end   -- still in it from the last round
    local c = v and C.configOf(v:getID())
    if not own then own = v and c and { model = v:getJBeamFilename(), config = deepcopy(c) } or nil end
    change(POLICE.model, POLICE.config)
    return true
  end

  -- ---------------------------------------------------------------- a new round, step by step
  local function getReady()
    T.leaveRide()
    C.stopWatching()
    if T.viewing() then T.stopReplay() end
    T.noQuestions()
    be:queueJS([[if(/^#\/(pause|bigmap)/.test(location.hash))bngApi.engineLua("guihooks.trigger('ChangeState',{state='play'})")]])
    job = { step = 'car', at = clock, n = s.n }
  end
  local function work()
    local j = job
    if not j or clock < j.at then return end
    if not live() or s.n ~= j.n then job = nil return end
    if j.step == 'car' then
      if gameplay_walk and gameplay_walk.isWalking() then
        local v = car()
        if v then be:enterVehicle(0, v) end
      end
      local changed
      if role() == 'cop' and s.opts.police then changed = policeCar() else changed = ownCar() end
      if not changed and not car() then change('pickup') changed = true end
      j.step, j.at, j.till = 'place', clock + (changed and 1.5 or 0.1), clock + 12
    elseif j.step == 'place' then
      local v = car()
      if not v or not C.mine()[v:getID()] then if clock > j.till then job = nil end return end   -- the others do not have it yet
      if be:getPlayerVehicleID(0) ~= v:getID() then be:enterVehicle(0, v) end
      local p = s.poses and s.poses[tostring(me())]
      if p then spawn.safeTeleport(v, vec3(p[1], p[2], p[3] + 0.2), quatFromDir(vec3(p[4], p[5], p[6]), UP), true, nil, nil, nil, true) end
      core_camera.setByName(0, 'orbit')
      j.step, j.at = 'settle', clock + 1.6
    elseif j.step == 'settle' then
      hold()
      j.step, j.at = 'done', clock + 0.6
    elseif j.step == 'done' then
      job = nil
      C.send({ t = 'chase', ['do'] = 'set', n = s.n })
    end
  end
  local function begin(phase, was)
    local r = role()
    if phase == 'prep' and r then getReady() end
    if (phase == 'count' or phase == 'head') and r and not held and (phase == 'count' or r == 'cop') then hold() end
    if phase == 'head' and r == 'run' then release() end
    if phase == 'go' then release() if r == 'cop' then siren(true) end end
    if phase == 'over' or phase == 'idle' then
      release()
      job = nil
      if was == 'go' then siren(false) end
      if phase == 'idle' and own then ownCar() end
    end
    if phase == 'over' and me() == 0 then
      local n = 0
      for _, x in pairs(s.sides) do if x == 'run' then n = n + 1 end end
      T.ask({ id = 'chase', from = "Chase", title = "Another round?", icon = 'carsChange', button = "Next round", time = 40, wait = 7,
        facts = { { icon = 'peopleOutline', keyLabel = "Runners", valueLabel = tostring(n) }, { icon = 'timer', keyLabel = "Time", valueLabel = s.opts.minutes .. " min" } },
        yes = function() C.overlay('call', { name = 'chase', arg = { ['do'] = 'start' } }) end })
    end
  end
  function H.told(m)
    if m['do'] == 'spot' then
      local ok, poses = pcall(findSpot, m.runs, m.cops, m.random, m.by)
      if not ok then log('E', 'convoy', 'chase spot: ' .. tostring(poses)) end
      return C.send({ t = 'chase', ['do'] = 'spot', n = m.n, poses = ok and poses or nil })
    end
    m.roles, m.sides, m.busted, m.score = m.roles or {}, m.sides or {}, m.busted or {}, m.score or {}
    if not m.poses and s and s.n == m.n then m.poses = s.poses end
    s, heardAt = m, clock
    local r = role()
    if m.n ~= seenN or m.phase ~= seenPhase then
      local was = m.n == seenN and seenPhase or 'idle'
      -- Someone who arrives late must not be held for a start that is long over.
      seenN, seenPhase = m.n, m.phase
      begin(m.phase, was)
    end
    seenRole = r
    block(r ~= nil)
    radar(live())
    hide()
    m.me = me()
    m.names = {}
    for pid, n in pairs(C.names()) do m.names[tostring(pid)] = T.safe(n) end
    C.overlay('chase', m)
  end
  function H.arrest(m) if s then C.overlay('arrest', m) end end
  -- The roads on the radar, sent once per map.
  local drawn = nil
  local function sendRoads()
    if drawn == getMissionFilename() then return end
    drawn = getMissionFilename()
    local nodes, out = map.getMap().nodes or {}, {}
    for a, n in pairs(nodes) do
      for b, link in pairs(n.links) do
        local m = nodes[b]
        if m and (a < b or not m.links[a]) then
          out[#out + 1] = string.format("%.0f,%.0f,%.0f,%.0f,%d", n.pos.x, n.pos.y, m.pos.x, m.pos.y, (link.drivability or 1) >= 0.8 and math.min(n.radius, m.radius) >= 2.4 and 1 or 0)
        end
      end
    end
    C.overlay('roads', { list = table.concat(out, ";") })
  end
  function H.uiReloaded() drawn = nil if live() then sendRoads() end end
  function H.blips(m)
    if not live() then return end
    sendRoads()
    C.overlay('blips', m)
    if m.list and m.list[1] and role() and m.who ~= role() then sound('event:>UI>Main>Click_Tonal_02', 0.5) end
  end
  -- ---------------------------------------------------------------- every frame
  local sent, slow = 0, 0
  local function where()
    local v = getPlayerVehicle(0)
    if not v then return end
    local p, d = v:getPosition(), v:getDirectionVector()
    be:queueJS(string.format("window.convoyUi&&window.convoyUi('me',[%.1f,%.1f,%.3f,%.3f,%.1f])", p.x, p.y, d.x, d.y, v:getVelocity():length()))
  end
  function H.update(dt)
    clock = clock + dt
    if not s then return end
    work()
    if live() then
      -- The host went quiet: never leave anyone stuck.
      if clock > heardAt + 8 then return H.reset() end
      if clock > sent then sent = clock + 0.05 where() end
    end
    if clock > slow then
      slow = clock + 0.4
      if held then order(getObjectByID(held), "if not controller.isFrozen then controller.setFreeze(1) end") end
      hide()
      radar(live())
      if role() then
        if freeroam_bigMapMode and freeroam_bigMapMode.bigMapActive() then freeroam_bigMapMode.exitBigMap(true) end
        -- A cop may always get back on the wheels. A runner only while no cop is around to see it.
        local ok = role() == 'cop' or s.phase == 'go'
        local v = car()
        if role() == 'run' and v then
          for _, o in pairs(C.others()) do
            if role(o.pid) == 'cop' then
              local x = o.vid and getObjectByID(o.vid)
              local at = x and (o.asleep and o.at and vec3(o.at[1], o.at[2], o.at[3]) or x:getPosition())
              if at and at:distance(v:getPosition()) < 150 then ok = false end
            end
          end
        end
        recover(ok and not held)
      end
    end
  end
  function H.reset()
    if not s then return end
    release()
    if seenPhase == 'go' then siren(false) end
    s, job = nil, nil
    seenN, seenPhase, seenRole = -1, 'idle', nil
    block(false)
    radar(false)
    hide()
    if own and C.ready() then pcall(ownCar) end
    own = nil
    C.overlay('chase', { phase = 'idle', n = -1 })
  end
  function H.mapGone() own, held, drawn = nil, nil, nil end
  return H
end
