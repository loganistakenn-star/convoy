-- Convoy, inside one car.
-- "mine":   measures this car up to 60 times a second and sends it straight to the Convoy app.
-- "theirs": receives a friend's car and steers this copy so it moves, turns and breaks the same.
-- Every copy stays a full physics car, so crashes between players are real crashes.
local M = {}
local ffi = require("ffi")
local socket = require("socket")
local min, max, abs = math.min, math.max, math.abs

pcall(ffi.cdef, [[
#pragma pack(push, 1)
typedef struct {
  uint8_t kind, pid, slot, flags; uint32_t seq; double t;
  float p[3];                 // where it is
  int16_t d[3], u[3];         // which way it points
  int16_t v[3], w[3], a[3];   // how fast it moves and spins, and how that speed is changing
  int8_t steer, throttle, brake, pbrake;
  int8_t gear; uint8_t lights, ignition, turn;   // turn: which swap this car's owner dates from
  double arrived;             // added by the app on this PC
} convoy_move_t;
#pragma pack(pop)
]])
local HEARD = ffi.sizeof("convoy_move_t")
local SIZE = HEARD - 8
local KIND_MOVE, KIND_HELLO = 1, 2
local SEND_PERIOD = 1 / 60
local REST_PERIOD = 0.2                -- a parked car only checks in now and then
local AXIS, SPEED, SPIN, ACCEL, PEDAL = 1 / 32000, 1 / 64, 1 / 200, 1 / 50, 1 / 127   -- what one step of each number means
local TOUCHED = 2                      -- flag: this car was just hit, so its speed is changing too fast to guess ahead

-- How firmly a copy follows. Gentle enough that hitting it still feels like hitting a car.
local POS_PULL, ROT_PULL = 10, 10       -- error to catch-up speed, per second
local VEL_BLEND, ROT_BLEND = 24, 24    -- how fast the speed itself is matched, per second
local MAX_ACC, MAX_ROT_ACC = 90, 60    -- m/s2, rad/s2
local FREE, EASE = 0.2, 0.4            -- after an impact: seconds let go, then seconds to take hold again
local MAX_AHEAD = 0.4                  -- never guess further ahead than this many seconds

local mode, udp, pid, slot, port
local swap = nil                        -- set after two players traded cars, so late packets about the old car are ignored
local jitter = 0                        -- how uneven the packets arrive, in seconds
local loose = 1                         -- 1 = follow the owner, 0 = free to be knocked about
local seq, sendTimer = 0, 0
local out = ffi.new("convoy_move_t")
local nodes, refs, core = {}, nil, 0

local function tell(fn, data) obj:queueGameEngineLua(string.format("if convoy then convoy.%s(%d, %q) end", fn, obj:getId(), jsonEncode(data))) end
local function good(x, limit) return x == x and x > -limit and x < limit end

-- ---------------------------------------------------------------- measuring
local vel, spin, dir, up, left = vec3(), vec3(), vec3(), vec3(), vec3()
local spinRaw, refPos, refVel, arm, move, part = vec3(), vec3(), vec3(), vec3(), vec3(), vec3()

local function measure(dt)
  vel:set(obj:getVelocityXYZ())
  dir:set(obj:getDirectionVectorXYZ())
  up:set(obj:getDirectionVectorUpXYZ())
  -- Spin, from how the car's own axis nodes move around its reference node.
  if not refs then return end
  spinRaw:set(0, 0, 0)
  refPos:set(obj:getNodePosition(refs.ref))
  refVel:set(obj:getNodeVelocityVector(refs.ref))
  for i = 1, 3 do
    arm:set(obj:getNodePosition(refs[i])) arm:setSub(refPos)
    move:set(obj:getNodeVelocityVector(refs[i])) move:setSub(refVel)
    local l2 = arm:squaredLength()
    if l2 > 0.01 then part:setCross(arm, move) part:setScaled(0.5 / l2) spinRaw:setAdd(part) end
  end
  spinRaw:setSub(spin)
  spinRaw:setScaled(min(1, dt / 0.04))
  spin:setAdd(spinRaw)
end

-- Pushes the whole car by the same rigid motion, so the push itself never bends anything. The engine
-- does it in one go on every physics step; parts that fell off are left alone.
local pushV, pushW, accel, turn, pushing = vec3(), vec3(), vec3(), vec3(), false
local function push(dv, dw)
  pushV:setAdd(dv)
  if dw then pushW:setAdd(dw) end
  pushing = true
end
local function commitPush(dt)
  if not pushing then return end
  pushing = false
  accel:setScaled2(pushV, 1 / dt)
  turn:setScaled2(pushW, 1 / dt)
  pushV:set(0, 0, 0) pushW:set(0, 0, 0)
  thrusters.applyAccel(accel, dt, core, turn)
end

-- ---------------------------------------------------------------- crashes between players
-- Both PCs work out the same crash a little differently. Each one measures how hard it knocked
-- the other player's car and tells the owner. The owner settles on the middle of the two results,
-- so both cars end up moving the same way on both screens.
local touching, felt, waiting = {}, {}, {}
local lastVel, nowVel, nudge, nudgeLeft = vec3(), vec3(), vec3(), 0
local lifeTime, sinceTouch, impact = 0, 10, nil

local function settle(theirs, ours)
  local c = ours and (theirs - ours) * 0.5 or theirs * 0.5
  local l = c:length()
  if l < (ours and 0.3 or 1) then return end
  if l > 12 then c = c * (12 / l) end
  nudge:set(nudge * (nudgeLeft / 0.1) + c)
  nudgeLeft = 0.1
end
local function feltBy(id)
  for i = #felt, 1, -1 do
    if felt[i].id == id and lifeTime - felt[i].t < 1.2 then return table.remove(felt, i) end
  end
end
function M.hit(id, x, y, z)
  if mode ~= "mine" then return end
  local dv = vec3(x, y, z)
  local f = not touching[id] and feltBy(id)
  if f then settle(dv, f.dv) else waiting[#waiting + 1] = { id = id, dv = dv, t = lifeTime } end
end

-- A sudden change of speed that also bent something: worth watching again.
local calmV, joltAt, joltHard, harm, harmWas = nil, -9, nil, 0, 0
local function jolts(dt)
  local now = beamstate.damage or 0
  if not calmV then calmV, harm, harmWas = vec3(nowVel), now, now return end
  local d = calmV:distance(nowVel)
  calmV:setAdd((nowVel - calmV) * min(1, dt / 0.1))
  if joltHard then
    joltHard = max(joltHard, d)
    if lifeTime - joltAt > 0.4 then
      if now - harmWas > 150 then tell("onCrash", { hard = joltHard, ago = lifeTime - joltAt }) end
      joltHard = nil
    end
  elseif d > 5 and lifeTime - joltAt > 2 then joltHard, joltAt = d, lifeTime
  else harmWas = harm + (harmWas - harm) * 0.5 harm = now end
end

local function crashes(dt)
  lifeTime = lifeTime + dt
  sinceTouch = sinceTouch + dt
  nowVel:set(obj:getVelocityXYZ())
  for _, id in ipairs(mapmgr.objectCollisionIds) do
    local c = touching[id]
    if not c then c = { from = vec3(lastVel), t = lifeTime } touching[id] = c end
    c.last = lifeTime
    sinceTouch = 0
  end
  for id, c in pairs(touching) do
    if lifeTime - c.last > 0.12 or lifeTime - c.t > 0.5 then
      touching[id] = nil
      local dv = nowVel - c.from
      if mode == "mine" then
        felt[#felt + 1] = { id = id, dv = dv, t = lifeTime }
        if #felt > 12 then table.remove(felt, 1) end
      elseif dv:length() > 1 then tell("onHit", { id = id, dv = { dv.x, dv.y, dv.z } }) end
    end
  end
  for i = #waiting, 1, -1 do
    local w = waiting[i]
    local f = not touching[w.id] and feltBy(w.id)
    if f then table.remove(waiting, i) settle(w.dv, f.dv)
    elseif lifeTime - w.t > 0.6 then table.remove(waiting, i) settle(w.dv) end
  end
  if nudgeLeft > 0 then
    local part = min(1, dt / nudgeLeft)
    push(nudge * part)
    nudge = nudge * (1 - part)
    nudgeLeft = max(0, nudgeLeft - dt)
  end
  jolts(dt)
  lastVel:set(nowVel)
  -- At the moment of impact a copy is let go so it reacts like a real car. Then it returns, even if
  -- the cars are still pressed together: each side then gives way until both screens agree.
  if sinceTouch > 1 then impact = nil elseif sinceTouch == 0 and not impact then impact = lifeTime end
  loose = impact and max(0.12, min(1, (lifeTime - impact - FREE) / EASE)) or 1
end

-- ---------------------------------------------------------------- doors, tailgates, cranes
local doors, moving, partState, partTimer, wantParts = nil, nil, {}, 0, nil
local SKIP = { steering = 1, steering_input = 1, throttle = 1, brake = 1, clutch = 1, parkingbrake = 1 }
local function findParts()
  doors, moving = {}, {}
  for _, c in ipairs(controller.getControllersByType("advancedCouplerControl") or {}) do doors[c.name or tostring(#doors)] = c end
  for _, h in pairs(hydros.hydros or {}) do
    local k = h.inputSource
    if type(k) == "string" and not SKIP[k] then moving[k] = true end
  end
end
local function watchParts(dt)
  partTimer = partTimer + dt
  if partTimer < 0.1 then return end
  partTimer = 0
  if not doors then findParts() end
  local d, h
  for name, c in pairs(doors) do
    local s = c.getGroupState()
    if s ~= partState["d" .. name] then partState["d" .. name] = s d = d or {} d[name] = s end
  end
  for k in pairs(moving) do
    local x = tonumber(electrics.values[k])
    if x and good(x, 1e4) and abs(x - (partState["h" .. k] or 0)) > 0.01 then partState["h" .. k] = x h = h or {} h[k] = x end
  end
  if d or h then tell("onParts", { d = d, h = h }) end
end
function M.parts(json)
  local p = jsonDecode(json)
  if mode ~= "theirs" or type(p) ~= "table" then return end
  wantParts = wantParts or { d = {}, h = {} }
  for k, s in pairs(p.d or {}) do wantParts.d[k] = s end
  for k, x in pairs(p.h or {}) do if type(x) == "number" then wantParts.h[k] = x end end
end
local function showParts(dt)
  if not wantParts then return end
  if not doors then findParts() end
  for k, x in pairs(wantParts.h) do if moving[k] then electrics.values[k] = x end end
  partTimer = partTimer + dt
  if partTimer < 0.25 then return end
  partTimer = 0
  for name, s in pairs(wantParts.d) do
    local c = doors[name]
    if c then
      local shut, now = tostring(s):lower():find("attached") ~= nil, tostring(c.getGroupState()):lower():find("attached") ~= nil
      if shut ~= now then if shut then c.tryAttachGroupImpulse() else c.detachGroup() end end
    end
  end
end

-- Hitches. The copy hooks up as soon as both halves are close enough.
local hitch = nil
function M.couple(on, tag)
  if on then hitch = { tag = tag, left = 6 } else hitch = nil beamstate.detachCouplers() end
end
local function hitching(dt)
  if not hitch then return end
  hitch.left = hitch.left - dt
  if beamstate.isCouplerAttached and beamstate.isCouplerAttached() or hitch.left < 0 then hitch = nil return end
  beamstate.attachCouplers(hitch.tag ~= "" and hitch.tag or nil)
end

-- ---------------------------------------------------------------- damage
-- A crash bends thousands of beams at once. Both sides work through them a few at a time, every frame,
-- so no single frame has to do it all.
local broken, sentLen, beams = {}, {}, {}
local passLeft, scanAt = 0, 0
local newBroken, newLen, sendIn = {}, {}, 0
local SCAN_TIME = 0.25                 -- seconds to look over the whole car once

local function flushDamage()
  if #newBroken == 0 and #newLen == 0 then return end
  obj:queueGameEngineLua(string.format("if convoy then convoy.onDamage(%d, '[%s]', '[%s]') end", obj:getId(), table.concat(newBroken, ","), table.concat(newLen, ",")))
  table.clear(newBroken) table.clear(newLen)
end
function M.scanPart(count)
  local floor = math.floor
  for _ = 1, count do
    scanAt = scanAt % #beams + 1
    local cid = beams[scanAt]
    if obj:beamIsBroken(cid) then
      if not broken[cid] then broken[cid] = true newBroken[#newBroken + 1] = cid end
    elseif obj:getBeamDeformation(cid) ~= 0 then
      local l, s = obj:getBeamRestLength(cid), sentLen[cid]
      if good(l, 1000) and (not s or abs(l - s) > 0.004) then
        sentLen[cid] = l
        newLen[#newLen + 1] = cid
        newLen[#newLen + 1] = floor(l * 10000 + 0.5) / 10000
      end
    end
  end
end

local lastDamage = 0
local function watchDamage(dt)
  local d = beamstate.damage or 0
  -- Two full looks after the last change: one during the crash and one when it has settled.
  if d ~= lastDamage then lastDamage = d passLeft = #beams * 2 end
  if passLeft > 0 and #beams > 0 then
    local n = min(passLeft, max(40, math.ceil(#beams * min(dt, 0.05) / SCAN_TIME)))
    passLeft = passLeft - n
    M.scanPart(n)
  end
  sendIn = sendIn - dt
  if sendIn <= 0 then sendIn = 0.08 flushDamage() end
end

-- The copy's side: what still has to break or bend.
local toBreak, breakAt, goal, bend, bendAt = {}, 1, {}, {}, 0
local extra, extras = {}, 0            -- broken here, but not (yet) on the owner's car
local function breakNow(cid)
  if extra[cid] then extra[cid] = nil extras = extras - 1 end
  if not broken[cid] then broken[cid] = true if not obj:beamIsBroken(cid) then obj:breakBeam(cid) end end
end
function M.damage(b, l)
  if mode ~= "theirs" then return end
  local count = #beams
  for _, cid in ipairs(b) do
    if type(cid) == "number" and cid >= 0 and cid < count and cid % 1 == 0 then toBreak[#toBreak + 1] = cid end
  end
  for i = 1, #l - 1, 2 do
    local cid, len = l[i], l[i + 1]
    if type(cid) == "number" and cid >= 0 and cid < count and cid % 1 == 0 and type(len) == "number" and good(len, 1000) and len > 0 then
      if not goal[cid] then bend[#bend + 1] = cid end
      goal[cid] = len
    end
  end
end
local function applyDamage(dt)
  if breakAt <= #toBreak then
    local last = min(#toBreak, breakAt + 11)
    for i = breakAt, last do breakNow(toBreak[i]) end
    breakAt = last + 1
    if breakAt > #toBreak then table.clear(toBreak) breakAt = 1 end
  end
  -- Metal bends into its new shape over a few frames instead of jumping there.
  local n, k = #bend, min(1, dt * 14)
  for _ = 1, min(n, 260) do
    if n == 0 then break end
    bendAt = bendAt % n + 1
    local cid = bend[bendAt]
    local to, now = goal[cid], obj:getBeamRestLength(cid)
    local left = to - now
    local done = broken[cid] or abs(left) < 0.003 or not good(now, 1000)
    if not broken[cid] then obj:setBeamLength(cid, done and to or now + left * k) end
    if done then goal[cid] = nil bend[bendAt] = bend[n] bend[n] = nil n = n - 1 bendAt = bendAt - 1 end
  end
end
local function forgetDamage()
  broken, sentLen, goal, bend, toBreak, breakAt, bendAt, extra, extras = {}, {}, {}, {}, {}, 1, 0, {}, 0
  passLeft, scanAt, lastDamage = 0, 0, 0
  table.clear(newBroken) table.clear(newLen)
end

-- ---------------------------------------------------------------- following
local got = nil            -- newest state from the owner
local spare = ffi.new("convoy_move_t")
local lastSeq, offset, oneWay = -1, nil, 0
local quietFor, farFor = 0, 0
local stats = { n = 0, err = 0, rot = 0, max = 0, jumps = 0 }
local seenGear, seenLights, seenIgnition, seenHorn

local function lights(bits)
  if bits == seenLights then return end
  seenLights = bits
  local on = function(n) return bit.band(bits, n) ~= 0 end
  electrics.setLightsState(on(2) and 2 or on(1) and 1 or 0)
  if on(4) and on(8) then electrics.set_warn_signal(true)
  else
    electrics.set_warn_signal(false)   -- not 0: in Lua that counts as on
    electrics.set_left_signal(on(4), false)
    electrics.set_right_signal(on(8), false)
  end
  electrics.set_fog_lights(on(16) and 1 or 0)
  electrics.set_lightbar_signal(on(64) and 2 or on(32) and 1 or 0)
end

local function controls(m, speed)
  local th, br, pb = m.throttle * PEDAL, m.brake * PEDAL, m.pbrake * PEDAL
  if m.gear < 0 then th, br = br, th                       -- the copy's gearbox reverses on the brake pedal
  elseif speed < 1.5 and br > 0.05 then br, pb = 0, 1 end   -- and must not creep backwards when stopped
  input.event("steering", m.steer * PEDAL, "FILTER_AI", nil, nil, nil, "ai")
  input.event("throttle", th, "FILTER_AI", nil, nil, nil, "ai")
  input.event("brake", br, "FILTER_AI", nil, nil, nil, "ai")
  input.event("parkingbrake", pb, "FILTER_AI", nil, nil, nil, "ai")
  if m.ignition ~= seenIgnition then seenIgnition = m.ignition; pcall(electrics.setIgnitionLevel, m.ignition) end
  local horn = bit.band(m.flags, 1) ~= 0
  if horn ~= seenHorn then if seenHorn ~= nil or horn then electrics.horn(horn) end seenHorn = horn end
  lights(m.lights)
end

local function receive()
  for _ = 1, 64 do
    local data = udp:receive()
    if not data then return end
    if #data == HEARD then
      local m = spare
      ffi.copy(m, data, HEARD)
      local ok = m.kind == KIND_MOVE and m.pid == pid and m.slot == slot and (not swap or m.turn == swap) and good(m.t, 1e12) and good(m.arrived, 1e12)
      for i = 0, 2 do ok = ok and good(m.p[i], 1e5) end
      ok = ok and m.ignition <= 3
      -- Late packets are ignored. A big jump backwards means the owner's car was reloaded.
      if ok and (m.seq > lastSeq or lastSeq - m.seq > 600) then
        if m.seq < lastSeq then offset = nil end
        lastSeq = m.seq
        got, spare = m, got or ffi.new("convoy_move_t")
        quietFor = 0
        -- The quickest packet so far shows how the two clocks line up; the rest is network wobble.
        local o = m.arrived - m.t
        if not offset or o < offset then offset = o else offset = offset + 0.0002 end
        jitter = jitter + (min(0.2, o - offset) - jitter) * 0.03
      end
    end
  end
end

local tp, td, tu, tv, tw, ta = vec3(), vec3(), vec3(), vec3(), vec3(), vec3()
local pos, ep, er, axis, dv, dw = vec3(), vec3(), vec3(), vec3(), vec3(), vec3()
-- Turns a direction along with the car's spin.
local function turned(v, age)
  axis:setCross(tw, v)
  axis:setScaled(age)
  v:setAdd(axis)
  v:normalize()
end
local function follow(dt)
  local m = got
  local age = max(0, min(MAX_AHEAD, socket.gettime() - m.t - offset + oneWay))
  tv:set(m.v[0] * SPEED, m.v[1] * SPEED, m.v[2] * SPEED)
  tw:set(m.w[0] * SPIN, m.w[1] * SPIN, m.w[2] * SPIN)
  ta:set(m.a[0] * ACCEL, m.a[1] * ACCEL, m.a[2] * ACCEL)
  td:set(m.d[0] * AXIS, m.d[1] * AXIS, m.d[2] * AXIS)
  tu:set(m.u[0] * AXIS, m.u[1] * AXIS, m.u[2] * AXIS)
  tp:set(m.p[0], m.p[1], m.p[2])
  -- Where the owner's car is right now, not where it was when the packet left. Its own acceleration is
  -- part of the guess, so a delayed car holds its line through a corner and stops where its owner stops.
  if bit.band(m.flags, TOUCHED) ~= 0 then ta:set(0, 0, 0) end
  local slowing = ta:dot(tv)
  local ahead = slowing < 0 and min(age, -tv:squaredLength() / slowing) or age   -- braking ends at a standstill
  axis:setScaled2(tv, ahead) tp:setAdd(axis)
  axis:setScaled2(ta, ahead * ahead * 0.5) tp:setAdd(axis)
  axis:setScaled2(ta, ahead) tv:setAdd(axis)
  turned(td, age)
  turned(tu, age)

  measure(dt)
  pos:set(obj:getPositionXYZ())
  ep:setSub2(tp, pos)
  local dist = ep:length()
  left:setCross(up, dir)
  er:setCross(dir, td)
  axis:setCross(up, tu) er:setAdd(axis)
  part:setCross(tu, td) axis:setCross(left, part) er:setAdd(axis)
  er:setScaled(0.5)
  local facing = dir:dot(td)

  stats.time = (stats.time or 0) + dt; stats.n = stats.n + 1; stats.err = stats.err + dist; stats.rot = stats.rot + er:length(); stats.max = max(stats.max, dist)

  -- Hopelessly far off (they teleported, or it is stuck behind something): put it in place.
  if dist > (6 + tv:length() * 0.25) * (loose < 1 and 1.6 or 1) or facing < 0 or up:dot(tu) < 0 then farFor = farFor + dt else farFor = 0 end
  if dist > 40 or farFor > 0.35 then
    farFor = 0
    stats.jumps = stats.jumps + 1
    obj:queueGameEngineLua(string.format("if convoy then convoy.place(%d,%f,%f,%f,%f,%f,%f,%f,%f,%f,%f,%f,%f) end",
      obj:getId(), tp.x, tp.y, tp.z, td.x, td.y, td.z, tu.x, tu.y, tu.z, tv.x, tv.y, tv.z))
    return controls(m, tv:length())
  end

  -- On an uneven connection the pull is softer, so the car glides instead of twitching.
  local calm = 1 / (1 + min(2, jitter * 30))
  local most = MAX_ACC * loose * dt
  dv:setScaled2(ep, POS_PULL * calm) dv:setAdd(tv) dv:setSub(vel)
  dv:setScaled(min(1, dt * VEL_BLEND * calm * loose))
  local l = dv:length()
  if l > most then dv:setScaled(most / l) end
  most = MAX_ROT_ACC * dt
  dw:setScaled2(er, ROT_PULL) dw:setAdd(tw) dw:setSub(spin)
  dw:setScaled(min(1, dt * ROT_BLEND * calm * loose))
  l = dw:length()
  if l > most then dw:setScaled(most / l) end

  -- A parked car that is already in place is left alone so it can rest.
  if not (dist < 0.03 and er:length() < 0.01 and tv:length() < 0.05 and vel:length() < 0.05) then
    push(dv, dw)
  end
  controls(m, tv:length())
end

-- Parts that broke only on this side. When there are many, and the crash is long over, ask for a repaired copy.
local heal = 0
local function checkBroken(dt)
  heal = extras > 40 and sinceTouch > 6 and #toBreak == 0 and #bend == 0 and heal + dt or 0
  if heal > 4 then
    heal = 0
    tell("onHeal", {})
  end
end
function M.onBeamBroke(id)
  if mode == "mine" then passLeft = #beams * 2
  elseif mode == "theirs" and not broken[id] and not extra[id] then extra[id] = true extras = extras + 1 end
end

-- ---------------------------------------------------------------- main loop
local speedNow, speedWas, gain = vec3(), vec3(), vec3()
-- How the speed is changing, over about a tenth of a second. Not during a crash: that is no steady push.
local function feel(dt)
  speedNow:set(obj:getVelocityXYZ())
  if sinceTouch < 0.3 then gain:set(0, 0, 0)
  else
    speedWas:setSub(speedNow)
    speedWas:setScaled(-1 / dt)
    speedWas:setSub(gain)
    speedWas:setScaled(min(1, dt / 0.09))
    gain:setAdd(speedWas)
    local l = gain:length()
    if l > 30 then gain:setScaled(30 / l) end
  end
  speedWas:set(speedNow)
end
local function whole(x, step, most) return max(-most, min(most, math.floor((tonumber(x) or 0) / step + 0.5))) end
local function put(to, v, step) to[0], to[1], to[2] = whole(v.x, step, 32000), whole(v.y, step, 32000), whole(v.z, step, 32000) end
local lastLook, restTimer = 0, 0
local function send()
  measure(SEND_PERIOD)
  local e = electrics.values
  put(out.d, dir, AXIS) put(out.u, up, AXIS) put(out.v, vel, SPEED) put(out.w, spin, SPIN) put(out.a, gain, ACCEL)
  out.steer = whole(input.state.steering and input.state.steering.val, PEDAL, 127)
  out.throttle, out.brake, out.pbrake = whole(e.throttle, PEDAL, 127), whole(e.brake, PEDAL, 127), whole(e.parkingbrake, PEDAL, 127)
  local g = e.gearIndex
  out.gear = type(g) == "number" and max(-9, min(20, g)) or 0
  local b = function(x, bitv) return x and x ~= 0 and bitv or 0 end
  out.lights = b(e.lowbeam, 1) + b(e.highbeam, 2) + b(e.signal_left_input, 4) + b(e.signal_right_input, 8) + b(e.fog, 16)
    + ((e.lightbar or 0) == 1 and 32 or 0) + ((e.lightbar or 0) == 2 and 64 or 0)
  out.flags = b(e.horn, 1) + (sinceTouch < 0.3 and TOUCHED or 0)
  out.ignition = max(0, min(3, tonumber(e.ignitionLevel) or 2))
  -- Nothing moved and no button changed: friends already know everything about this car.
  local look = out.steer * 7 + out.throttle * 1009 + out.brake * 200003 + out.pbrake * 3000017 + out.lights * 700000001 + out.gear * 31 + out.flags * 13 + out.ignition * 17
  restTimer = restTimer + SEND_PERIOD
  local still = look == lastLook and sinceTouch > 1 and vel:squaredLength() < 0.0025 and spin:squaredLength() < 0.0009
  if still and restTimer < REST_PERIOD then return end
  lastLook, restTimer = look, 0
  seq = seq + 1
  out.turn = swap or 0
  out.kind, out.pid, out.slot, out.seq, out.t = KIND_MOVE, pid, slot, seq, socket.gettime()
  out.p[0], out.p[1], out.p[2] = obj:getPositionXYZ()
  udp:send(ffi.string(out, SIZE))
end

local helloTimer = 0
function M.updateGFX(dt)
  if not mode or dt <= 0 then return end
  crashes(dt)
  hitching(dt)
  if mode == "mine" then
    commitPush(dt)
    feel(dt)
    sendTimer = sendTimer + dt
    if sendTimer >= SEND_PERIOD * 0.9 then sendTimer = 0; send() end
    watchDamage(dt)
    watchParts(dt)
    return
  end
  helloTimer = helloTimer - dt
  if helloTimer <= 0 then
    helloTimer = 1
    udp:send(string.char(KIND_HELLO, pid, slot))
  end
  receive()
  quietFor = quietFor + dt
  if got and quietFor < 1 then follow(dt)
  elseif got then -- nothing heard for a second: brake to a stop instead of driving off
    input.event("throttle", 0, "FILTER_AI", nil, nil, nil, "ai")
    input.event("parkingbrake", 1, "FILTER_AI", nil, nil, nil, "ai")
  end
  commitPush(dt)
  applyDamage(dt)
  showParts(dt)
  checkBroken(dt)
end

local function close() if udp then udp:close() udp = nil end end

function M.start(newMode, appPort, newPid, newSlot, newSwap)
  close()
  local traded = mode and newMode ~= mode
  swap = newSwap and newSwap % 256
  udp = socket.udp()
  udp:settimeout(0)
  udp:setpeername("127.0.0.1", appPort)
  mode, port, pid, slot = newMode, appPort, newPid, newSlot
  seq = 0; sendTimer = SEND_PERIOD; got = nil; lastSeq = -1; offset = nil; helloTimer = 0
  nodes, refs = {}, nil
  local r = v.data.refNodes and v.data.refNodes[0]
  if r then refs = { ref = r.ref, r.back, r.left, r.up } core = r.ref end
  beams = {}
  for _, b in pairs(v.data.beams) do beams[#beams + 1] = b.cid end
  for _, n in pairs(v.data.nodes) do nodes[#nodes + 1] = n.cid end
  forgetDamage()
  touching, felt, waiting, partState = {}, {}, {}, {}
  seenGear, seenIgnition, seenLights, seenHorn = nil, nil, nil, nil
  wantParts = nil
  calmV, joltAt = nil, lifeTime
  if mode == "mine" then
    passLeft = #beams
    if traded then   -- it was a friend's: let go of the pedals and use this player's own gearbox setting
      for _, n in ipairs({ "steering", "throttle", "brake", "parkingbrake" }) do input.event(n, 0, "FILTER_AI", nil, nil, nil, "ai") end
      local c = controller.mainController
      if c and c.setGearboxMode then pcall(c.setGearboxMode, settings.getValue("defaultGearboxBehavior") or "arcade") end
    end
  else
    if ai then ai.setMode("disabled") end
    local c = controller.mainController
    if c and c.setGearboxMode then pcall(c.setGearboxMode, "arcade") end
  end
end
function M.stop() mode = nil; close() end
function M.lag(ms) oneWay = max(0, min(0.25, (tonumber(ms) or 0) / 1000)) end
function M.onReset()
  forgetDamage()
  heal = 0
  calmV, joltAt, joltHard = nil, lifeTime, nil
  touching, felt, waiting, partState, nudgeLeft = {}, {}, {}, {}, 0
  seenIgnition, seenLights, seenHorn = nil, nil, nil
end
function M.report()
  local n = max(1, stats.n)
  -- The car's shape: how far each node is from the reference node. Used to compare a copy with the real one.
  local shape = {}
  for i = 1, #nodes, 5 do
    local cid = nodes[i]
    shape[#shape + 1] = { cid, math.floor(vec3(obj:getNodePosition(cid)):length() * 1000 + 0.5) }
  end
  tell("onReport", { fps = stats.n > 0 and stats.time and stats.time > 0 and stats.n / stats.time or 0, frames = stats.n, err = stats.err / n, rot = stats.rot / n, max = stats.max, jumps = stats.jumps, speed = vel:length(),
    nodes = #nodes, shape = shape, jitter = jitter, contact = sinceTouch, damage = beamstate.damage, broken = tableSize(broken), mode = mode })
  stats = { n = 0, err = 0, rot = 0, max = 0, jumps = 0 }
end
M.onExtensionUnloaded = close
return M
