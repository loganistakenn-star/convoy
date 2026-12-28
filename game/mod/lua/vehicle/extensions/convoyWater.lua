-- Convoy: how standing water feels. The rain (convoyParts/weather.lua) says how deep it is under each wheel of the car you
-- drive. Water holds a wheel back, so a puddle on one side pulls the car over, and at speed it gets under the tyres and
-- lifts them until they hardly touch the road.
local M = {}
local min, max = math.min, math.max
local wet, age, mass = {}, 9, nil

local function weigh()
  local sum = 0
  for _, n in pairs(v.data.nodes or {}) do sum = sum + obj:getNodeMass(n.cid) end
  return max(sum, 100)
end

-- Four numbers for each wheel in water: the two nodes of its axle, how deep in metres, and 1 in front.
function M.deep(...)
  local list = { ... }
  wet, age = {}, 0
  for i = 1, #list - 3, 4 do wet[#wet + 1] = { a = list[i], b = list[i + 1], deep = list[i + 2], front = list[i + 3] == 1 } end
end

-- What one wheel feels, in newtons: held back, and lifted. load: its share of the car's weight.
function M.felt(deep, speed, load, front)
  -- The rear wheels run where the front ones have just pushed the water away.
  local much = front and 1 or 0.45
  local hold = 55 * min(deep, 0.3) * speed * speed * much
  local most = load * 0.24
  hold = most * hold / (hold + most)
  local x = max(0, min(1, (speed - 15) / 15))
  local lift = load * 0.62 * x * x * (3 - 2 * x) * min(1, deep / 0.04) * (front and 1 or 0.4)
  return hold, lift
end

local push = vec3()
function M.updateGFX(dt)
  age = age + dt
  if #wet == 0 or age > 0.4 or dt <= 0 then return end
  local going = obj:getVelocity()
  local speed = math.sqrt(going.x * going.x + going.y * going.y)
  if speed < 1.5 then return end
  mass = mass or weigh()
  local load = mass * 9.81 / max(4, wheels and wheels.wheelRotatorCount or 4)
  for _, w in ipairs(wet) do
    local hold, lift = M.felt(w.deep, speed, load, w.front)
    push:set(-going.x / speed * hold * 0.5, -going.y / speed * hold * 0.5, lift * 0.5)
    obj:applyForceVectorTime(w.a, push, dt)
    obj:applyForceVectorTime(w.b, push, dt)
  end
end

function M.onReset() wet = {} end
return M
