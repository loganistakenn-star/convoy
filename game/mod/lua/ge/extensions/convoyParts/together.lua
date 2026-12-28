-- Convoy: things friends do together. Each one uses the part of BeamNG made for it: the activity prompt for
-- questions, the seats for riding along, the GPS and maps for marked places, the replay system for crashes.
-- C gives access to the lobby, which lives in convoy.lua.
local UP = vec3(0, 0, 1)
return function(C)
  local T = {}
  local clock = 0
  local function me() local l = C.lobby() return l and l.pid end
  -- The game's messages may read text as markup, so names and titles from other players are stripped first.
  local function safe(text) return (tostring(text or ''):gsub("[<>%[%]{}&|@\\%c]", "")) end
  local function nameOf(pid) local n = safe(C.names()[pid]) return n ~= "" and n or "A friend" end
  T.safe = safe
  local function say(id, text, icon, time, keys)
    guihooks.trigger('Message', { msg = text, category = 'convoy' .. id, icon = icon, ttl = time or 5, actionItems = keys and fillActionLabels(keys) or nil })
  end
  local function hush(id) guihooks.trigger('Message', { category = 'convoy' .. id, clear = true }) end
  local function far(a, b)
    local d, unit = translateDistance(a:distance(b), "auto")
    return string.format(d < 10 and unit ~= "m" and unit ~= "ft" and "%.1f %s" or "%.0f %s", d, unit)
  end
  local function myPlace() local v = getPlayerVehicle(0) return v and v:getPosition() or core_camera.getPosition() end
  -- From my car to a name tag, in steps that are easy to read while driving.
  function T.far(p)
    local d, unit = translateDistance(myPlace():distance(p), "auto")
    if unit == "m" or unit == "ft" then return string.format("%d %s", d > 100 and math.floor(d / 10 + 0.5) * 10 or math.floor(d + 0.5), unit) end
    return string.format("%.1f %s", d, unit)
  end
  local function carName(model)
    local ok, m = pcall(core_vehicles.getModel, model)
    m = ok and m and m.model
    return m and m.Name and safe((m.Brand and m.Brand .. " " or "") .. m.Name) or "car"
  end

  -- ---------------------------------------------------------------- questions
  -- The same prompt the game shows at a mission or a garage. One at a time; it waits while a menu is open.
  local prompt, closing = nil, false
  local function onRoad() local r = ui_router and ui_router.getCurrent() return r and r.resolved and r.resolved.name == 'play' end
  local function closePrompt()
    closing = true
    ui_missionInfo.closeDialogue()
    guihooks.trigger('ActivityAcceptUpdate', nil)
    closing = false
  end
  local function endPrompt(said)
    local p = prompt
    if not p then return end
    prompt = nil
    if p.shown then closePrompt() end
    if said then p.yes() elseif p.no then p.no() end
  end
  local function showPrompt()
    local p = prompt
    p.shown = true
    ui_missionInfo.openActivityAcceptDialogue({ { heading = p.title, preheadings = { p.from or "Online" }, icon = p.icon, props = p.facts or {}, buttonLabel = p.button,
      convoy = p.id, buttonFun = function() if prompt == p then endPrompt(true) end end } })
  end
  local function ask(p)
    if C.chasing() and p.id:find('^mark') then return say('mark', p.title, 'mapPoint') end   -- no questions at full speed
    endPrompt(false)
    if p.wait then p.wait = clock + p.wait end
    p.till = clock + (p.time or 25)
    prompt = p
    if onRoad() and not p.wait then showPrompt() end
  end
  T.ask = ask
  function T.noQuestions() if prompt then endPrompt(false) end end
  -- The game closes its prompts when you stop or drive off. This question is not about a place, so it comes back.
  function T.onMissionInfoChangedState(_, now, content)
    if closing or not prompt then return end
    if now == 'opened' then if not (content and content[1] and content[1].convoy == prompt.id) then prompt.shown = false prompt.wait = clock + 1 end return end
    if not prompt.shown then return end
    if prompt.quiet and clock < prompt.quiet then return end
    prompt.shown = false
    local now2 = getPlayerVehicle(0)
    local moving = now2 and now2:getVelocity():length() or 0
    -- Closed by hand while standing still or driving steadily means no.
    if prompt.speed and math.abs(moving - prompt.speed) < 0.25 then local p = prompt prompt = nil if p.no then p.no() end else prompt.wait = clock + 0.3 end
  end
  local function keepPrompt()
    if not prompt then return end
    if clock > prompt.till then return endPrompt(false) end
    local v = getPlayerVehicle(0)
    prompt.speed = v and v:getVelocity():length() or 0
    local road = onRoad()
    if not road then prompt.shown = false
    elseif not prompt.shown and clock > (prompt.wait or 0) then showPrompt() end
  end

  -- Rows of three behind and beside the one who called, so nobody lands on somebody else.
  local function lineUp(p, f, n)
    f = vec3(f.x, f.y, 0)
    f:normalize()
    return p + vec3(f.y, -f.x, 0) * (({ [0] = 0, 1, -1 })[n % 3] * 4) - f * (math.floor(n / 3) * 8), quatFromDir(f, UP)
  end
  T.lineUp = lineUp

  -- ---------------------------------------------------------------- marked places
  local marks = {}   -- pid -> { pos, till }
  local function setMark(pid, pos)
    marks[pid] = pos and { pos = pos, till = clock + 120 } or nil
    if gameplay_rawPois then gameplay_rawPois.clear() end   -- the big map lists marked places too
  end
  local function lookedAt()
    local from, dir = vec3(core_camera.getPosition()), vec3(core_camera.getForward())
    for _ = 1, 12 do
      local d = castRayStatic(from, dir, 1500)
      if d < 1500 then return from + dir * d end
      dir.z = dir.z - 0.02   -- just above the horizon counts as the road below it
      dir:normalize()
    end
  end
  function T.mark()
    if not me() or not C.ready() then return end
    local pos
    if freeroam_bigMapMode and freeroam_bigMapMode.bigMapActive() then
      pos = core_groundMarkers.currentlyHasTarget() and core_groundMarkers.getTargetPos()
      if not pos then return say('mark', "Set a destination on the map first, then mark it for everyone.", 'mapPoint') end
      pos = vec3(pos)
    else pos = lookedAt() end
    if not pos then return say('mark', "Look at a place on the ground to mark it.", 'mapPoint') end
    local old = marks[me()]
    if old and old.pos:distance(pos) < 6 then
      setMark(me()) C.send({ t = 'mark' })
      return say('mark', "Mark removed", 'mapPoint', 3)
    end
    setMark(me(), pos)
    C.send({ t = 'mark', pos = { pos.x, pos.y, pos.z } })
    say('mark', "Marked for everyone", 'mapPoint', 3)
    Engine.Audio.playOnce('AudioGui', 'event:>UI>Bigmap>Select')
  end
  function T.marked(m)
    if not m.pos then
      setMark(m.pid)
      if prompt and prompt.id == 'mark' .. m.pid then endPrompt(false) end
      return
    end
    local pos = vec3(m.pos[1], m.pos[2], m.pos[3])
    setMark(m.pid, pos)
    if prompt and not prompt.id:find('^mark') then return say('mark', nameOf(m.pid) .. " marked a place", 'mapPoint') end   -- a real question stays
    ask({ id = 'mark' .. m.pid, title = nameOf(m.pid) .. " marked a place", icon = 'mapPoint', button = "Set route", time = 10,
      facts = { { icon = 'routeSimple', keyLabel = "Distance", valueLabel = far(myPlace(), pos) } },
      yes = function() freeroam_bigMapMode.setNavFocus(pos) end })
  end
  local beam, beamTop = ColorF(1, 1, 1, 1), vec3()
  -- What convoy.lua draws a label for: name, distance, colour and place.
  function T.labels()
    local out, cam = {}, core_camera.getPosition()
    if freeroam_bigMapMode and freeroam_bigMapMode.bigMapActive() then return out end   -- the map has pins of its own
    for pid, k in pairs(marks) do
      local hex = C.color(pid)
      local d = cam:distance(k.pos)
      beam.red, beam.green, beam.blue = tonumber(hex:sub(2, 3), 16) / 255, tonumber(hex:sub(4, 5), 16) / 255, tonumber(hex:sub(6, 7), 16) / 255
      beam.alpha = math.max(0.15, math.min(0.6, d / 250))
      beamTop:set(k.pos.x, k.pos.y, k.pos.z + 1000)
      debugDrawer:drawCylinder(k.pos, beamTop, math.max(d / 400, 0.1), beam)   -- as the game marks a GPS destination
      if clock > (k.textAt or 0) then k.textAt = clock + 0.7 k.text = pid == me() and "Your mark" or nameOf(pid) k.far = T.far(k.pos) end
      out[#out + 1] = { key = 'mark' .. pid, text = k.text, second = k.far, color = hex, pos = k.pos, d = d }
    end
    return out
  end
  function T.onDrawOnMinimap()
    for pid, k in pairs(marks) do
      local hex = C.color(pid)
      ui_apps_minimap_utils.simpleCircleWithEdgePointer(k.pos, color(tonumber(hex:sub(2, 3), 16), tonumber(hex:sub(4, 5), 16), tonumber(hex:sub(6, 7), 16), 255), nil, 7)
    end
  end
  function T.onGetRawPoiListForLevel(_, list)
    for _, o in pairs(C.others()) do
      local veh = o.vid and o.slot < 20 and not C.chasing() and C.carOf(o.pid) == C.key(o.pid, o.slot) and getObjectByID(o.vid)
      if veh then
        local at = o.asleep and o.at and vec3(o.at[1], o.at[2], o.at[3]) or veh:getPosition()
        list[#list + 1] = { id = 'convoyFriend' .. o.pid, data = { type = 'playerVehicle', id = 'convoyFriend' .. o.pid, customGroupTags = { 'convoyFriends' } }, clusterType = 'convoyFriend',
          markerInfo = { bigmapMarker = { pos = at, icon = 'poi_fasttravel_round_orange', cardIcon = 'carStarred', cluster = false, name = nameOf(o.pid), description = "Driving the " .. carName(o.spec.model) .. ".",
            quickTravelPosRotFunction = function(_, mine) local v = getObjectByID(o.vid) local d = v and v:getDirectionVector() or vec3(0, 1, 0) return lineUp(v and not o.asleep and v:getPosition() or at, d, 1) end } } }
      end
    end
    for pid, k in pairs(marks) do
      list[#list + 1] = { id = 'convoyMark' .. pid, data = { type = 'convoyMark', id = 'convoyMark' .. pid, customGroupTags = { 'convoyMarks' } }, clusterType = 'convoyMark',
        markerInfo = { bigmapMarker = { pos = k.pos, icon = 'poi_exclamationmark_round', cardIcon = 'mapPoint', cluster = false,
          name = pid == me() and "Your mark" or nameOf(pid) .. "'s mark", description = "Marked for everyone in the lobby." } } }
    end
  end

  -- A tab of its own beside the map's Points of Interest and Challenges.
  function T.onBigmapBuildGroupData(groups)
    groups.convoyFriends = { label = "Friends", icon = 'peopleOutline' }
    groups.convoyMarks = { label = "Marked places", icon = 'mapPoint' }
  end
  function T.onBigmapBuildCustomGroupStructures(tabs)
    table.insert(tabs, { key = 'convoy', icon = 'peopleOutline', title = "Online", groupIds = { 'convoyFriends', 'convoyMarks' } })
  end

  -- ---------------------------------------------------------------- everyone here
  function T.here()
    local v = getPlayerVehicle(0)
    if not me() or not v then return end
    if not next(C.others()) then return say('here', "Nobody else is on the map yet.", 'peopleOutline') end
    local p, d, u = v:getPosition(), v:getDirectionVector(), v:getDirectionVectorUp()
    C.send({ t = 'ask', what = 'here', pose = { p.x, p.y, p.z, d.x, d.y, d.z, u.x, u.y, u.z } })
    say('here', "Asked everyone to come to you", 'peopleOutline')
  end
  local function comeTo(m)
    T.leaveRide()
    C.stopWatching()
    local v = getPlayerVehicle(0)
    if not v or C.owner()[v:getID()] then v = C.myCar() end
    if not v then return end
    local n = 1
    for pid in pairs(C.names()) do if pid ~= m.pid and pid < me() then n = n + 1 end end
    local to, rot = lineUp(vec3(m.pose[1], m.pose[2], m.pose[3]), vec3(m.pose[4], m.pose[5], m.pose[6]), n)
    spawn.safeTeleport(v, to + UP * 0.3, rot, nil, nil, nil, nil, false)
  end

  -- ---------------------------------------------------------------- cars
  local before = nil   -- the car you had before driving a copy of someone else's
  local function theirs(pid)
    local k = C.carOf(pid)
    local o = k and C.others()[k]
    if not o then say('car', nameOf(pid) .. " has no car on the map yet.", 'car') return end
    if not o.vid then say('car', "That is a modded car you do not have.", 'car') return end
    return o, getObjectByID(o.vid)
  end
  local function change(model, config)
    local v = C.myCar()
    T.leaveRide()
    C.stopWatching()
    if v then return core_vehicles.replaceVehicle(model, { config = config }, v) end
    return core_vehicles.spawnNewVehicle(model, { config = config })
  end
  function T.try(pid)
    local o = theirs(pid)
    if not o then return end
    local v = C.myCar()
    local c = v and C.configOf(v:getID())
    if v and c and not before then before = { model = v:getJBeamFilename(), config = deepcopy(c) } end
    if change(o.spec.model, deepcopy(o.spec.config)) then say('car', "You have a copy of " .. nameOf(pid) .. "'s " .. carName(o.spec.model), 'car') end
  end
  function T.mineBack()
    local b = before
    if not b then return end
    before = nil
    change(b.model, b.config)
  end
  function T.swap(pid)
    local o = theirs(pid)
    if not o then return end
    if not C.myCar() then return say('car', "You need a car of your own to swap.", 'car') end
    C.send({ t = 'ask', what = 'swap', to = pid })
    say('car', "Asked " .. nameOf(pid) .. " to swap cars", 'carsChange')
  end

  function T.swapped(a, b)
    before = nil
    if a ~= me() and b ~= me() then return say('car', nameOf(a) .. " and " .. nameOf(b) .. " swapped cars", 'carsChange') end
    say('car', "You swapped cars with " .. nameOf(a == me() and b or a), 'carsChange')
  end

  -- ---------------------------------------------------------------- riding along
  -- BeamNG has real passenger seats. Your own car stays parked, and everyone sees you sitting in the friend's car.
  local ride = nil     -- { vid, pid, slot, seat }
  local rides = {}     -- pid -> the car and seat that friend is riding in
  local HANDS_OFF = { "reset_physics", "reset_all_physics", "recover_vehicle", "recover_vehicle_alt", "recover_to_last_road", "loadHome", "saveHome", "reload_vehicle", "reload_all_vehicles", "parts_selector", "vehicle_selector", "nodegrabberRender" }
  local function guard(on)
    core_input_actionFilter.setGroup('convoyRide', HANDS_OFF)
    core_input_actionFilter.addAction(0, 'convoyRide', on)
  end
  local function hold(veh, on) if veh then veh:queueLuaCommand(on and "input.event('throttle',0,1) input.event('brake',0,1) input.event('parkingbrake',1,1)" or "input.event('parkingbrake',0,1)") end end
  local function seatOf(vid) local p = gameplay_seatOccupants.getPlayerPresence(0) return p and p.vehicleId == vid and p.seatId or nil end
  local function freeSeat(vid)
    for _, s in ipairs(gameplay_seatOccupants.getSeats(vid)) do if not s.isDriver and not s.occupied then return s.seatId, s.cameraName end end
  end
  local function tellRide()
    if not ride then C.send({ t = 'ride' }) return C.send({ t = 'watch' }) end
    C.send({ t = 'ride', pid2 = ride.pid, slot2 = ride.slot, seat = ride.seat })
    C.send({ t = 'watch', pid = ride.pid })   -- so the host sends what happens around that car
  end
  function T.ride(pid)
    local o, veh = theirs(pid)
    if not veh then return end
    C.stopWatching()
    C.wake(o)
    hold(C.myCar(), true)
    local seat, cam = freeSeat(o.vid)
    veh.playerUsable = true
    local ok = seat and gameplay_seatOccupants.requestEnterSeat(o.vid, seat, 0, "passenger")
    if ok then core_camera.setByName(0, cam or "occupant." .. seat)
    else gameplay_seatOccupants.requestUnseatedPresence(0, o.vid, "passenger") end   -- no seat left: from outside, as a guest
    veh.playerUsable = false
  end
  function T.leaveRide() if ride then local v = C.myCar() if v then be:enterVehicle(0, v) end end end
  -- Also when you walk up to the car and open the door yourself.
  function T.switched(vid)
    local k = C.owner()[vid]
    local o = k and C.others()[k]
    if o then
      ride = { vid = vid, pid = o.pid, slot = o.slot, seat = seatOf(vid) }
      guard(true)
      tellRide()
      say('ride', "Riding with " .. nameOf(o.pid), 'personSolid', 7, { { action = "switch_next_vehicle", label = "Back to your car" }, { action = "toggleWalkingMode", label = "Get out" } })
    elseif ride then
      ride = nil
      guard(false)
      hush('ride')
      tellRide()
      if C.mine()[vid] then hold(getObjectByID(vid), false) end
    end
  end
  -- The game asks this when it cannot tell: a friend's car is never yours to drive.
  function T.onResolveVehiclePresenceMode(q) if C.owner()[q.vehicleId] then q.mode = "passenger" end end
  function T.rides(m)
    local was = rides[m.pid]
    rides[m.pid] = m.pid2 and { pid = m.pid2, slot = m.slot2, seat = m.seat } or nil
    if m.pid2 == me() and not (was and was.pid == me()) then say('rider', nameOf(m.pid) .. " is riding with you", 'personSolid')
    elseif was and was.pid == me() and m.pid2 ~= me() then say('rider', nameOf(m.pid) .. " got out", 'personSolid') end
  end
  function T.riding(pid) return rides[pid] ~= nil end
  -- Who sits where, for everyone to see, in each player's own colour.
  local sat = {}   -- vid -> seat -> pid
  local function dummy(vid, seat, pid)
    local hex, n, random = C.color(pid), 0, math.random
    math.random = function() n = n + 1 return tonumber(hex:sub(n * 2, n * 2 + 1), 16) end   -- the game picks a random jacket; this makes it the player's colour
    local ok = pcall(gameplay_seatOccupants.setDummyOccupant, vid, seat)
    math.random = random
    return ok
  end
  local function seats()
    if not gameplay_seatOccupants or gameplay_seatOccupants.debugDisableOccupantSystem then return end
    local want = {}
    local function sit(vid, seat, pid) if vid and seat then want[vid] = want[vid] or {} want[vid][seat] = want[vid][seat] or pid end end
    local walking = gameplay_walk and gameplay_walk.isWalking()
    for k, o in pairs(C.others()) do
      local veh = o.vid and o.slot < 20 and not o.asleep and getObjectByID(o.vid)
      if veh then
        local driver, free
        for _, s in ipairs(gameplay_seatOccupants.getSeats(o.vid)) do if s.isDriver then driver = s.seatId elseif not s.occupied then free = true end end
        local inside = C.driving(o.pid) == o.slot and not rides[o.pid]
        if driver and inside then sit(o.vid, driver, o.pid) end
        -- On foot you can open a friend's door like any other.
        local open = walking and driver and inside and free or false
        if ride and ride.vid == o.vid then open = false end
        if o.open ~= open then o.open = open veh.playerUsable = open end
      end
    end
    for pid, r in pairs(rides) do if pid ~= me() then sit(C.vidOf(r.pid, r.slot), r.seat, pid) end end
    for vid, list in pairs(sat) do
      for seat, pid in pairs(list) do
        if not (want[vid] and want[vid][seat] == pid) then pcall(gameplay_seatOccupants.clearDummyOccupant, vid, seat) list[seat] = nil end
      end
      if not next(list) then sat[vid] = nil end
    end
    for vid, list in pairs(want) do
      local now = {}
      for _, s in ipairs(gameplay_seatOccupants.getSeats(vid)) do now[s.seatId] = s end
      for seat, pid in pairs(list) do
        if now[seat] and not now[seat].occupied and dummy(vid, seat, pid) then sat[vid] = sat[vid] or {} sat[vid][seat] = pid end
      end
    end
  end
  function T.freeSeats(vid) for seat in pairs(sat[vid] or {}) do pcall(gameplay_seatOccupants.clearDummyOccupant, vid, seat) end sat[vid] = nil end

  -- ---------------------------------------------------------------- crash replays
  -- The game's own replay system keeps recording quietly. While you watch, your real car stands still for the others.
  local FILES = { "replays/convoy_a.rpl", "replays/convoy_b.rpl" }
  local rec, recWait, file = nil, 0, 1    -- rec = { since }
  local crash = nil                       -- { vid, pos, at, hard, pid, slot }
  local view = nil
  local real = {}
  local function stream() return be:getFileStream() end
  local function stopRec(delete)
    if rec and core_replay.getState() == 'recording' then stream():stop() end
    if delete and rec then FS:removeFile(FILES[file]) end
    rec = nil
  end
  local function keepRec()
    if view or not C.recording() then if rec and not view then stopRec(true) crash = nil end return end
    local state = core_replay.getState()
    if rec and state ~= 'recording' and clock > rec.since + 1 then rec, crash = nil, nil recWait = clock + 2 end   -- someone else stopped it
    if rec and clock > rec.since + 120 and not (crash and clock < crash.at + 60) and not (prompt and prompt.id == 'replay') then stopRec(false) crash = nil recWait = clock end
    if not rec and state == 'inactive' and clock >= recWait then
      file = 3 - file
      if not stream():record(FILES[file]) then rec = { since = clock } else recWait = clock + 30 end
    end
  end
  -- A car came or went. The recording must only know cars that are here.
  function T.carsChanged() if rec and not view then stopRec(false) crash = nil recWait = clock + 1.5 end end
  function T.onCrash(vid, hard, ago)
    if not rec or view then return end
    local pid, slot = C.whose(vid)
    if not pid then return end
    if crash and clock < crash.at + 4 then crash.hard = math.max(crash.hard, hard) return end
    crash = { vid = vid, pos = core_replay.getPositionSeconds() - ago, at = clock - ago, hard = hard, pid = pid, slot = slot }
  end
  -- A recording shows people in seats that are empty. The game knows who really sits there.
  local function tidySeats(hide)
    if not gameplay_seatOccupants then return end
    for _, list in ipairs({ C.owner(), C.mine() }) do for vid in pairs(list) do
      local veh, d = getObjectByID(vid), core_vehicle_manager.getVehicleData(vid)
      d = veh and d and d.vdata
      local taken, empty = {}, {}
      for _, s in ipairs(d and gameplay_seatOccupants.getSeats(vid) or {}) do taken[s.seatId] = s.occupied end
      for _, c in pairs(d and d.cargoStorage or {}) do
        local seat = type(c.groupId) == "string" and c.groupId:match("^(.*)Occupant$")
        if seat and c.partPath and not taken[seat] then empty[c.partPath] = true end
      end
      for _, meshes in ipairs({ d and d.flexbodies or {}, d and d.props or {} }) do for _, m in pairs(meshes) do
        local kind = m.originalMesh or m.mesh
        if empty[m.partPath] and (kind == "character_torso" or kind == "character_head") then for eye = 0, 7 do veh:setMeshHiddenInRenderView(m.mesh, eye, hide) end end
      end end
      if d and not hide then gameplay_seatOccupants.refreshOccupantMeshes(vid) end
    end end
  end
  local function finish()
    local v = view
    if not v then return end
    view = nil
    C.cinema()
    hush('replay')
    if core_replay.getState() == 'playback' then core_replay.stopAndUnload() end
    FS:removeFile(FILES[file])
    rec, crash, recWait = nil, nil, clock + 1
    pcall(tidySeats, false)
    C.release()
  end
  local function play(c)
    if not rec or not c or not getObjectByID(c.vid) then return say('replay', "That crash is no longer recorded.", 'replay') end
    T.leaveRide()
    C.stopWatching()
    local s = stream()
    s:stop()
    s:setPaused(false)
    rec = nil
    view = { c = c, from = math.max(0.1, c.pos - 5), hit = c.pos, to = c.pos + 4, step = 1, at = clock }
    if s:play(FILES[file]) ~= 0 then view = nil recWait = clock + 2 return say('replay', "The replay could not be opened.", 'replay') end
  end
  function T.replay()
    if view then return finish() end
    if C.chasing() then return say('replay', "Replays wait until the chase is over.", 'replay') end
    if not crash then return say('replay', "No crash in the last minutes.", 'replay') end
    local c = crash
    C.send({ t = 'ask', what = 'replay', ago = math.min(119, clock - c.at), of = c.pid, slot = c.slot })
    play(c)
  end
  function T.again() if view and view.step == 2 then stream():seek(view.from / view.total) view.slow = nil C.cinema(view.c.vid, 2) end end
  function T.stopReplay() finish() end
  function T.viewing() return view ~= nil end
  local function keepView()
    local v = view
    if not v then return end
    if v.step == 1 then
      local total = core_replay.getTotalSeconds() or 0
      if core_replay.getState() == 'playback' and total > 0 then
        v.step, v.total, v.to = 2, total, math.min(v.to, total - 0.15)
        stream():seek(v.from / total)
        C.cinema(v.c.vid, 2)
        pcall(tidySeats, true)
        say('replay', "Crash replay", 'replay', 30, { { action = "convoyReplay", label = "Back to driving" } })
      elseif clock > v.at + 6 then finish() end
      return
    end
    if core_replay.getState() ~= 'playback' then return finish() end
    local pos = core_replay.getPositionSeconds()
    if clock < v.at + 0.5 then return end
    if pos >= v.to then return finish() end
    -- Real speed on the way in, slow motion as it happens.
    local slow = pos > v.hit - 0.5 and pos < v.hit + 1.3
    if slow ~= v.slow then
      v.slow = slow
      stream():setSpeed(slow and 0.22 or 1)
      if slow then C.cinema(v.c.vid, 4) end
    end
  end
  -- The player's own recordings go first: Convoy's makes room for them.
  local function manners(on)
    -- The game says why a recording ended. Nobody asked for this one, so that would only confuse.
    if on and not real.displayMsg then
      real.displayMsg = core_replay.displayMsg
      core_replay.displayMsg = function(level, ...) if rec or view or clock < recWait + 3 then return log('I', 'convoy', 'replay: ' .. dumps(...)) end return real.displayMsg(level, ...) end
    elseif not on and real.displayMsg then core_replay.displayMsg, real.displayMsg = real.displayMsg, nil end
    for _, n in ipairs({ "toggleRecording", "startRecording" }) do
      if on and not real[n] then
        real[n] = core_replay[n]
        core_replay[n] = function(...) if view then return end if rec then stopRec(true) crash = nil end recWait = clock + 3 return real[n](...) end
      elseif not on and real[n] then core_replay[n], real[n] = real[n], nil end
    end
  end

  -- ---------------------------------------------------------------- questions from friends, and their answers
  function T.asked(m)
    local who = nameOf(m.pid)
    local function reply(yes) C.send({ t = 'answer', what = m.what, to = m.pid, yes = yes }) end
    if m.what == 'swap' then
      local k = C.carOf(m.pid)
      local o = k and C.others()[k]
      if not o or not o.vid or not C.myCar() then return reply(false) end
      ask({ id = 'swap', title = who .. " wants to swap cars", icon = 'carsChange', button = "Swap cars", facts = { { icon = 'car', keyLabel = "You get", valueLabel = carName(o.spec.model) } },
        yes = function() reply(true) end, no = function() reply(false) end })
    elseif m.what == 'here' then
      ask({ id = 'here', title = who .. " wants everyone together", icon = 'peopleOutline', button = "Go there", facts = { { icon = 'routeSimple', keyLabel = "Distance", valueLabel = far(myPlace(), vec3(m.pose[1], m.pose[2], m.pose[3])) } },
        yes = function() comeTo(m) reply(true) end, no = function() reply(false) end })
    elseif m.what == 'replay' then
      local vid = C.vidOf(m.of, m.slot)
      local at = rec and core_replay.getPositionSeconds() - m.ago
      if not vid or not at or at < 0.5 then return end
      local c = { vid = vid, pos = at, at = clock - m.ago, hard = 0, pid = m.of, slot = m.slot }
      ask({ id = 'replay', title = who .. " is watching the crash again", icon = 'replay', button = "Watch the replay", time = 15, yes = function() play(c) reply(true) end })
    end
  end
  function T.answered(m)
    local who = nameOf(m.pid)
    if m.what == 'swap' then if not m.yes then say('car', who .. " kept their car", 'carsChange') end
    elseif m.what == 'here' then say('here' .. m.pid, who .. (m.yes and " is here" or " is staying where they are"), 'peopleOutline')
    elseif m.what == 'replay' and m.yes then say('replay' .. m.pid, who .. " is watching too", 'replay') end
  end
  -- A friend opened a lobby while you drive on your own.
  function T.invited(m)
    if me() then return end
    local facts = { { icon = 'terrain', keyLabel = "Map", valueLabel = safe(m.map) } }
    if (tonumber(m.players) or 0) > 0 then facts[2] = { icon = 'peopleOutline', keyLabel = "Players", valueLabel = string.format("%d of %d", m.players, tonumber(m.max) or 0) } end
    ask({ id = 'invite', title = safe(m.name) .. " opened a lobby", icon = 'peopleOutline', button = "Join", time = 30, facts = facts, yes = function() C.overlay('join', { code = tostring(m.code) }) end })
  end

  -- ---------------------------------------------------------------- the radial menu and the Online page
  local ROOT = '/root/sandbox/convoy/'
  local function item(list, title, icon, fn, off) table.insert(list, { title = title, icon = icon, enabled = not off, onSelect = function() fn() return { 'hide' } end }) end
  function T.radial(q)
    q.addEntry({ level = ROOT, uniqueID = 'convoyItems', generator = function(list)
      if not me() then return end
      local seen = {}
      for _, o in pairs(C.others()) do if o.slot < 20 and not seen[o.pid] then seen[o.pid] = true table.insert(list, { title = nameOf(o.pid), icon = 'personSolid', ['goto'] = ROOT .. 'p' .. o.pid .. '/', ignoreAsRecentAction = true }) end end
      item(list, 'Mark this place', 'mapPoint', T.mark)
      if next(C.others()) then item(list, 'Everyone here', 'peopleOutline', T.here) end
      if crash then item(list, 'Watch the last crash', 'replay', T.replay) end
      item(list, 'Chat', 'chatBubble', C.chat)
      item(list, 'Players and maps', 'terrain', C.menu)
    end })
    for pid = 0, 32 do
      q.addEntry({ level = ROOT .. 'p' .. pid .. '/', uniqueID = 'convoyFriend', generator = function(list)
        if not me() or not C.carOf(pid) then return end
        item(list, 'Ride along', 'seatArrowInLeft', function() T.ride(pid) end)
        item(list, 'Watch', 'movieCamera', function() C.watch(pid) end)
        item(list, 'Go to them', 'locationDestination', function() C.goTo(pid) end)
        item(list, 'Drive a copy of their car', 'copy', function() T.try(pid) end)
        item(list, 'Swap cars', 'carsChange', function() T.swap(pid) end)
      end })
    end
  end
  local DO = { ride = T.ride, try = T.try, swap = T.swap, here = T.here, mark = T.mark, replay = T.replay, mineBack = T.mineBack }
  function T.act(m)
    if C.chasing() and m.what ~= 'mark' and m.what ~= 'replay' then return say('chase', "That has to wait until the chase is over.", 'timer') end
    if DO[m.what] then DO[m.what](tonumber(m.pid)) end
  end
  local seen = ''
  local function report()
    local cars = {}
    for _, o in pairs(C.others()) do if o.slot < 20 and C.carOf(o.pid) == C.key(o.pid, o.slot) then cars[tostring(o.pid)] = { car = carName(o.spec.model), with = rides[o.pid] and rides[o.pid].pid, here = o.vid ~= nil } end end
    local v = C.myCar()
    cars.me = { car = v and carName(v:getJBeamFilename()), before = before ~= nil, crash = crash ~= nil, with = ride and ride.pid }
    local text = jsonEncode(cars)
    if text ~= seen then seen = text C.overlay('people', cars) end
  end

  -- ---------------------------------------------------------------- every frame
  local slow = 0
  function T.update(dt)
    clock = clock + dt
    keepPrompt()
    if not me() or not C.ready() then return end
    keepView()
    if view then return end
    keepRec()
    for pid, k in pairs(marks) do if clock > k.till then setMark(pid) end end
    if clock > slow then
      slow = clock + 0.5
      -- The seat is only known a moment after getting in.
      if ride and ride.seat ~= seatOf(ride.vid) then ride.seat = seatOf(ride.vid) tellRide() end
      local ok, why = pcall(seats)
      if not ok then log('E', 'convoy', 'seats: ' .. tostring(why)) end
      report()
      if crash and not crash.told and clock > crash.at + 3 then
        crash.told = true
        if crash.hard > 6 and not C.chasing() then say('replay', "What a crash", 'carCrash', 8, { { action = "convoyReplay", label = "Watch the replay" } }) end
      end
    end
  end
  function T.begin() manners(true) recWait = clock + 5 seen = '' end
  function T.left(pid) rides[pid] = nil setMark(pid) end
  function T.reset()
    finish()
    if prompt then prompt.no = nil endPrompt(false) end
    T.leaveRide()
    if ride then ride = nil guard(false) end
    stopRec(true)
    manners(false)
    for vid in pairs(sat) do T.freeSeats(vid) end
    marks, rides, crash, before, seen = {}, {}, nil, nil, ''
    if gameplay_rawPois then gameplay_rawPois.clear() end
  end
  return T
end
