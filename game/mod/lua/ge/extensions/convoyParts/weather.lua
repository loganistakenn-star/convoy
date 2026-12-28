-- Convoy: rain. The host picks the weather and it travels with the time of day, see shareEnv. First the clouds close and
-- the light goes grey, then it rains, the roads get wet and slippery, puddles form (shaders/convoy/wet.cs.hlsl), and in a storm the streets fill up.
-- Everything here is put back the way it was once the sky has cleared.
return function(C)
  local W = {}
  local UP = vec3(0, 0, 1)
  local ART = "/art/convoy/"
  -- One scale from a clear sky to a thunderstorm. Anything in between is a mix of its two neighbours.
  local STOPS = {
    { name = "Clear",        grey = 0,    mist = 0,    rain = 0,    wet = 0,    flood = 0, gloom = 0 },
    { name = "Misty",        grey = 0.45, mist = 1,    rain = 0,    wet = 0.15, flood = 0, gloom = 0 },
    { name = "Drizzle",      grey = 0.75, mist = 0.25, rain = 0.14, wet = 0.6,  flood = 0, gloom = 0.05 },
    { name = "Rain",         grey = 0.95, mist = 0.1,  rain = 0.5,  wet = 1,    flood = 0, gloom = 0.45 },
    { name = "Thunderstorm", grey = 1,    mist = 0.1,  rain = 1,    wet = 1,    flood = 1, gloom = 1 },
  }
  local film, pond
  local level, auto, autoAt, live = 0, false, 0, false
  local grey, mist, rain, wet, flood, gloom = 0, 0, 0, 0, 0, 0
  local clock, on, heard = 0, false, false
  local old = {}            -- what the sky was like before
  local drops = nil
  local function mix(a, b, t) return a + (b - a) * t end
  local function at(x)
    local i = clamp(math.floor(x), 0, 3)
    local a, b, k = STOPS[i + 1], STOPS[i + 2], {}
    for n, v in pairs(a) do if n ~= "name" then k[n] = mix(v, b[n], x - i) end end
    return k
  end
  local function soft(a, b, x) x = clamp((x - a) / (b - a), 0, 1) return x * x * (3 - 2 * x) end
  local function toward(x, to, step) if x < to then return math.min(to, x + step) end return math.max(to, x - step) end
  local function first(class) local n = scenetree.findClassObjects(class) return n and n[1] and scenetree.findObject(n[1]) end
  local function sitting(eye) return core_camera.isCameraInside and core_camera.isCameraInside(0, eye) == 1 end
  local function drop(o) if o and scenetree.findObjectById(o) then scenetree.findObjectById(o):delete() end end

  local function make(name, class, fields)
    local o = scenetree.findObject(name)
    if o then return o end
    o = createObject(class)
    for _, f in ipairs(fields) do o:setField(f[1], f[2], f[3]) end
    o.canSave = false
    o:registerObject(name)
    return o
  end

  -- ---------------------------------------------------------------- the sky
  -- The game's 3D clouds block the sun by themselves. Where they are switched off, the light is dimmed by hand.
  local function thick() return settings.getValue("GraphicCloudsQuality") ~= "Disabled" end
  local SKY = { sunScaleGradientFile = "storm_sun.png", ambientScaleGradientFile = "storm_ambient.png", fogScaleGradientFile = "storm_fog.png", colorizeGradientFile = "storm_colorize.png", castShadows = "0" }
  local shownGrey, shownMist, stormy = -1, -1, false
  local function exposure() return scenetree.findObject("PostEffectLocalExposureObject") end
  local function daylight()
    local t = core_environment.getTimeOfDay()
    t = t and t.time or 0
    return 1 - soft(0.2, 0.27, math.min(t, 1 - t))
  end
  local function look(flash)
    local e = exposure()
    if e then e.exposureBiasEV = (tonumber(settings.getValue("GraphicEVCompensation", 0)) or 0) + ((thick() and 0.6 or 1.6) * grey - 0.75 * gloom) * daylight() - (flash or 0) end
    if math.abs(grey - shownGrey) + math.abs(mist - shownMist) < 0.01 and not (grey == 0 and mist == 0 and shownGrey + shownMist ~= 0) then return end
    shownGrey, shownMist = grey, mist
    local info, clouds, sun = scenetree.theLevelInfo, old.clouds, old.sun
    if info and old.fog then info.fogDensity = old.fog + 0.0003 * grey + 0.0002 * mist info:postApply() end
    if clouds and old.cloud then clouds.coverage = mix(old.cloud, 3, soft(0, 0.9, grey))
      clouds.altitudeKm, clouds.height = mix(old.high, math.min(old.high, 0.6), grey), mix(old.tall, 6, grey)
      clouds:postApply() end
    if sun and (grey > 0.55) ~= stormy then
      stormy = grey > 0.55
      for k, v in pairs(SKY) do
        if stormy then old[k] = sun:getField(k, 0) end
        if thick() then v = k == "castShadows" and old[k] or k == "sunScaleGradientFile" and "storm_cloud.png" or v end
        sun:setField(k, 0, stormy and (k == "castShadows" and v or ART .. v) or old[k] or "")
      end
      sun:postApply()
    end
  end
  -- The host's own cloud and fog settings, in the units of core_environment.getState.
  function W.give(s) if on then s.cloudCover, s.fogDensity, s.numOfDrops = old.sCloud, old.sFog, old.sDrops end end
  function W.take(s)
    if not on then return end
    if s.fogDensity then old.sFog, old.fog = s.fogDensity, s.fogDensity / 1000 end
    s.cloudCover, s.fogDensity, s.numOfDrops = nil, nil, nil
    shownGrey = -1
  end

  -- ---------------------------------------------------------------- wet roads
  local roads, todo, wetShown, look4 = nil, {}, 0, nil
  local function collect()
    roads, look4 = {}, scenetree.findClassObjects("Material") or {}
  end
  local function gather(n)
    while look4 and n > 0 do
      local name = table.remove(look4)
      if not name then look4 = nil return end
      n = n - 1
      local m = scenetree.findObject(name)
      local kind = m and m:getField("annotation", 0) or ""
      if (kind == "ASPHALT" or kind == "STREET" or kind == "CONCRETE" or kind == "SIDEWALK" or kind == "ROAD_LINES") and not name:find("^convoy") then
        local r = { m = m, rough = {} }
        for i = 0, 3 do r.rough[i] = tonumber(m:getField("roughnessFactor", i)) end
        roads[#roads + 1] = r
      end
    end
  end
  local function paint(r, w)
    for i = 0, 3 do
      if r.rough[i] then r.m:setField("roughnessFactor", i, tostring(r.rough[i] * mix(1, 0.45, w))) end
    end
    r.m:flush()
    r.m:reload()
  end
  -- Smoother roads glint under lamps. By day the wet shader does it all, and repainting a road costs up to 30 ms, so this is
  -- only done in the dark, once, and one road at a time.
  local paintAt = 0
  local function shine()
    local want = wetShown
    if wet < 0.25 then want = 0 elseif wet > 0.4 and daylight() < 0.3 then want = 1 end
    if want ~= wetShown and not roads then collect() end
    gather(60)
    if look4 or not roads then return end
    if want ~= wetShown and #todo == 0 then
      wetShown = want
      for _, r in ipairs(roads) do todo[#todo + 1] = r end
    end
    if #todo > 0 and clock > paintAt then
      paintAt = clock + 0.5
      paint(table.remove(todo), wetShown)
    end
  end

  -- ---------------------------------------------------------------- grip
  local grip, gripShown = nil, 0
  local HARD = { ASPHALT = true, COBBLESTONE = true, ROCK = true, METAL = true, WOOD = true, RUMBLE_STRIP = true }
  local function slip(force)
    local w = clamp(wet * 0.8 + flood * 0.2, 0, 1)
    if not force and math.abs(w - gripShown) < 0.04 then return end
    gripShown = w
    local particles = require("particles")
    local mats = particles.getMaterialsParticlesTable()
    local splash = particles.getMaterialIDByName and particles.getMaterialIDByName(mats, "ASPHALT_WET")
    if not grip then
      grip = {}
      for name, g in pairs(core_environment.groundModels or {}) do
        local c, kind = g.cdata, mats[g.cdata.collisiontype]
        kind = kind and kind.name
        if HARD[kind] then grip[name] = { c = c, a = c.staticFrictionCoefficient, b = c.slidingFrictionCoefficient, t = c.collisiontype, s = c.skidMarks, road = kind == "ASPHALT" } end
      end
    end
    for name, g in pairs(grip) do
      g.c.staticFrictionCoefficient, g.c.slidingFrictionCoefficient = g.a * mix(1, 0.78, w), g.b * mix(1, 0.72, w)
      if g.road and splash then
        g.c.collisiontype = w > 0.3 and splash or g.t
        g.c.skidMarks = w <= 0.3 and g.s
      end
      be:setGroundModel(name, g.c)
    end
  end

  -- ---------------------------------------------------------------- the ground around the camera
  -- A map of 96 by 96 cells of 4 metres: how high the road is, whether the sky is open above it, how level it is. The
  -- wet shader reads it as a picture. Each cell is looked at once, the nearest first, a few in every frame.
  local CELL, SIDE, REACH = 4, 96, 32
  local roads2, cells, order, mapCount, mapAt, mapTurn = nil, {}, nil, 0, {}, 0
  for _, f in ipairs(FS:findFiles("/temp/convoy/", "ground_*.dds", 0, false, false)) do FS:removeFile(f) end
  local function chart()
    roads2 = {}
    local nodes = (map.getMap() or {}).nodes or {}
    for a, n in pairs(nodes) do
      for b, l in pairs(n.links or {}) do
        local m = nodes[b]
        if m and (a < b or not (m.links or {})[a]) and (l.drivability or 1) > 0.2 then
          local s = { a = n.pos, b = m.pos, ra = n.radius + 3, rb = m.radius + 3 }
          local r = math.max(s.ra, s.rb) + CELL
          for x = math.floor((math.min(s.a.x, s.b.x) - r) / REACH), math.floor((math.max(s.a.x, s.b.x) + r) / REACH) do
            for y = math.floor((math.min(s.a.y, s.b.y) - r) / REACH), math.floor((math.max(s.a.y, s.b.y) + r) / REACH) do
              local k = x .. " " .. y
              local box = roads2[k]
              if not box then box = {} roads2[k] = box end
              box[#box + 1] = s
            end
          end
        end
      end
    end
  end
  local function survey(ix, iy, high)
    local x, y = (ix + 0.5) * CELL, (iy + 0.5) * CELL
    local best, z, flat = 1e9, nil, 1
    for _, s in ipairs(roads2[math.floor(x / REACH) .. " " .. math.floor(y / REACH)] or {}) do
      local dx, dy = s.b.x - s.a.x, s.b.y - s.a.y
      local long = dx * dx + dy * dy
      local t = long > 0 and clamp(((x - s.a.x) * dx + (y - s.a.y) * dy) / long, 0, 1) or 0
      local qx, qy, qz = s.a.x + dx * t, s.a.y + dy * t, mix(s.a.z, s.b.z, t)
      local d = math.sqrt((x - qx) ^ 2 + (y - qy) ^ 2)
      if d < mix(s.ra, s.rb, t) and d < best and math.abs(qz - high) < 60 then
        local hit = be:getSurfaceHeightBelow(vec3(qx, qy, qz + 1.5))
        best, z = d, math.abs(hit - qz) < 1.5 and hit or qz
        flat = clamp(1.2 - math.abs(s.b.z - s.a.z) / math.max(1, math.sqrt(long)) * 9, 0, 1)
      end
    end
    local floor = z or be:getSurfaceHeightBelow(vec3(x, y, high + 1.5))
    if floor < -1e6 then floor = high end
    return { z = z, flat = flat, open = castRayStatic(vec3(x, y, floor + 0.6), UP, 60) >= 60 }
  end
  local function key(ix, iy) return (ix + 32768) * 65536 + iy + 32768 end
  local function cellOf(p) return cells[key(math.floor(p.x / CELL), math.floor(p.y / CELL))] end
  local function whole(n) return string.char(n % 256, math.floor(n / 256) % 256, math.floor(n / 65536) % 256, math.floor(n / 16777216) % 256) end
  local HEAD, sheet
  local lookTimer = hptimer()
  local function mapping(eye)
    if not roads2 then chart() end
    if not order then
      order = {}
      for x = 0, SIDE - 1 do for y = 0, SIDE - 1 do order[#order + 1] = { x = x - SIDE / 2, y = y - SIDE / 2 } end end
      table.sort(order, function(a, b) return a.x * a.x + a.y * a.y < b.x * b.x + b.y * b.y end)
    end
    local cx, cy = math.floor(eye.x / CELL), math.floor(eye.y / CELL)
    if not mapAt.x or math.abs(cx - mapAt.x) > 10 or math.abs(cy - mapAt.y) > 10 or math.abs(eye.z - mapAt.z) > 80 then
      mapAt = { x = cx, y = cy, z = math.floor(eye.z), next = 1, new = true }
    end
    -- Never more than a third of a millisecond in one frame.
    lookTimer:stopAndReset()
    while mapAt.next <= #order do
      local o = order[mapAt.next]
      local k = key(mapAt.x + o.x, mapAt.y + o.y)
      mapAt.next = mapAt.next + 1
      if not cells[k] then
        cells[k], mapAt.new = survey(mapAt.x + o.x, mapAt.y + o.y, eye.z), true
        if lookTimer:stop() > 0.33 then break end
      end
    end
    if not sheet then
      -- The first one soon, for what is near, then one a second while there is news.
      if not mapAt.new or clock < mapTurn or mapAt.next < 700 then return end
      mapAt.new, mapTurn = false, clock + 1
      sheet = { x0 = mapAt.x - SIDE / 2, y0 = mapAt.y - SIDE / 2, base = mapAt.z - 300, row = 0 }
    end
    if not HEAD then
      local h = { "DDS ", whole(124), whole(0x100F), whole(SIDE), whole(SIDE), whole(SIDE * 4) }
      for _ = 1, 13 do h[#h + 1] = whole(0) end
      for _, n in ipairs({ 32, 0x41, 0, 32, 0xFF0000, 0xFF00, 0xFF, 0xFF000000, 0x1000, 0, 0, 0, 0 }) do h[#h + 1] = whole(n) end
      HEAD = table.concat(h)
    end
    local s = sheet
    for y = s.row, math.min(SIDE, s.row + 6) - 1 do for x = 0, SIDE - 1 do
      local c = cells[key(s.x0 + x, s.y0 + y)]
      local h = c and c.z and clamp(math.floor((c.z - s.base) * 100 + 1.5), 1, 65535) or 0
      s[#s + 1] = string.char((not c or c.open) and 255 or 0, math.floor(h / 256), h % 256, c and math.floor(c.flat * 255) or 255)
    end end
    s.row = s.row + 6
    if s.row < SIDE then return end
    sheet = nil
    -- A new name each time, because the game keeps a picture it has read. The old ones go the next time the game starts.
    mapCount = mapCount + 1
    local file = "/temp/convoy/ground_" .. os.time() .. "_" .. mapCount .. ".dds"
    writeFile(file, HEAD .. table.concat(s))
    film:setTexture(3, file)
    film:setShaderConst("$mapState", string.format("%d %d %d 1", s.x0, s.y0, s.base))
  end

  -- ---------------------------------------------------------------- cars in the water
  -- The same dips as in the shader, so a splash comes where the eye sees a puddle.
  local function dice(x, y)
    local a, b, c = (x * 0.1031) % 1, (y * 0.1030) % 1, (x * 0.0973) % 1
    local d = (y * 0.1099) % 1
    local k = a * (d + 33.33) + b * (c + 33.33) + c * (a + 33.33) + d * (b + 33.33)
    a, b, c, d = a + k, b + k, c + k, d + k
    return ((a + b) * c) % 1
  end
  local function lumps(x, y)
    local i, j = math.floor(x), math.floor(y)
    local u, w = x - i, y - j
    u, w = u * u * (3 - 2 * u), w * w * (3 - 2 * w)
    return mix(mix(dice(i, j), dice(i + 1, j), u), mix(dice(i, j + 1), dice(i + 1, j + 1), u), w)
  end
  local function puddle(x, y)
    local dip = lumps(x * 0.19, y * 0.19) * 0.46 + lumps(x * 0.53 + 17, y * 0.53 + 17) * 0.3 + lumps(x * 1.7 + 5, y * 1.7 + 5) * 0.15 + 0.03
    return soft(-0.01, 0.06, dip - mix(mix(0.95, 0.575, soft(0.25, 1, wet)), 0.42, flood))
  end
  local tracks, jets, active = {}, {}, {}
  -- Water thrown up by the tyres: a sheet of drops with a veil of finer ones in it, and mist behind the car. A few emitters
  -- ride along with the nearest cars. The pictures of splashing water are the game's own.
  local SPLASH = "art/shapes/particles/"
  local DROPS = {
    ConvoySheetDrops = { picture = SPLASH .. "sea_splash2.dds", drag = 0.35, fall = 0.9, life = 720, vary = 200, spin = 110, alpha = { 0.0, 0.85, 0.6, 0 }, sizes = { 0.2, 0.55, 1.0, 1.5 }, times = { 0, 0.08, 0.5, 1 } },
    ConvoyVeilDrops = { picture = SPLASH .. "Particle_splash.dds", drag = 0.6, fall = 0.75, life = 800, vary = 250, spin = 70, alpha = { 0.0, 0.9, 0.55, 0 }, sizes = { 0.3, 0.8, 1.4, 2.0 }, times = { 0, 0.1, 0.5, 1 } },
    ConvoyMistDrops = { picture = ART .. "mist.png", drag = 1.6, fall = 0.05, life = 1100, vary = 400, spin = 40, alpha = { 0, 0.13, 0.07, 0 }, sizes = { 0.5, 1.3, 2.4, 3.4 }, times = { 0, 0.2, 0.6, 1 } },
  }
  -- At night spray shows the light that falls on it: white in front of headlights, red behind tail lights.
  local GLOW = { [""] = { 1, 1, 1, 0 }, Lit = { 0.95, 0.92, 0.84, 0.45 }, Red = { 0.62, 0.1, 0.07, 0.3 } }
  local function jet(k, kind)
    local o = jets[k] and scenetree.findObjectById(jets[k])
    if o then return o end
    if not scenetree.findObject("ConvoySheetJet") then
      for kindOf, d in pairs(DROPS) do for glow in pairs(GLOW) do
        local name = kindOf .. glow
        local f = { { "textureName", 0, d.picture }, { "animTexName", 0, d.picture }, { "dragCoefficient", 0, tostring(d.drag) }, { "gravityCoefficient", 0, tostring(d.fall) }, { "inheritedVelFactor", 0, "0" }, { "lifetimeMS", 0, tostring(d.life) },
          { "lifetimeVarianceMS", 0, tostring(d.vary) }, { "spinRandomMin", 0, tostring(-d.spin) }, { "spinRandomMax", 0, tostring(d.spin) }, { "spinSpeed", 0, "0.3" }, { "useInvAlpha", 0, "1" } }
        for i = 1, 4 do
          f[#f + 1] = { "colors", i - 1, "0.95 0.95 0.95 " .. d.alpha[i] }
          f[#f + 1] = { "sizes", i - 1, tostring(d.sizes[i]) }
          f[#f + 1] = { "times", i - 1, tostring(d.times[i]) }
        end
        make(name, "ParticleData", f)
      end end
      local function emitter(name, drops, every, vary, uneven, spread, off)
        make(name, "ParticleEmitterData", { { "particles", 0, drops }, { "ejectionPeriodMS", 0, every }, { "periodVarianceMS", 0, vary }, { "ejectionVelocity", 0, "1" }, { "velocityVariance", 0, uneven }, { "thetaMin", 0, "0" }, { "thetaMax", 0, spread },
          { "phiVariance", 0, "360" }, { "ejectionOffset", 0, off }, { "blendStyle", 0, "NORMAL" }, { "softParticles", 0, "1" }, { "softnessDistance", 0, "0.3" } })
      end
      for glow in pairs(GLOW) do
        emitter("ConvoySheetJet" .. glow, "ConvoySheetDrops" .. glow, "5", "2", "0.55", "16", "0.06")
        emitter("ConvoyVeilJet" .. glow, "ConvoyVeilDrops" .. glow, "6", "3", "0.6", "24", "0.1")
        emitter("ConvoyMistJet" .. glow, "ConvoyMistDrops" .. glow, "16", "8", "0.5", "60", "0.3")
      end
    end
    o = createObject("ParticleEmitterNode")
    o:setField("emitter", 0, kind)
    o:setField("dataBlock", 0, "lightExampleEmitterNodeData1")
    o:setField("active", 0, "0")
    o.canSave = false
    o:registerObject("")
    jets[k] = o:getID()
    return o
  end
  -- Particles shine by themselves, so at night they are made darker and thinner by hand. A puddle throws up less than a
  -- flooded street.
  local tinted
  local function tint()
    local day = math.floor(daylight() * 4 + 0.5) / 4
    local full = math.floor(flood * 4 + 0.5) / 4
    if day + full * 10 == tinted then return end
    for name, d in pairs(DROPS) do for glow, g in pairs(GLOW) do
      local o = scenetree.findObject(name .. glow)
      if not o then return end
      local plain, night = glow == "", { 0.2, 0.2, 0.2 }
      local much = mix(0.35 + g[4], 1, day) * (name == "ConvoyMistDrops" and 1 or mix(0.3, 1, full))
      for i = 1, 4 do
        o:setField("colors", i - 1, string.format("%.3f %.3f %.3f %.3f", mix(plain and night[1] or g[1], 0.95, day), mix(plain and night[2] or g[2], 0.95, day), mix(plain and night[3] or g[3], 0.95, day), d.alpha[i] * much))
      end
      o:reload()
    end end
    tinted = day + full * 10
  end
  local aim = MatrixF(true)
  local throwOne
  -- Every light has its own emitters, made when first needed. The ones not in use now stand still.
  local function throw(k, kind, on, at, way, glow)
    for g in pairs(GLOW) do throwOne(k .. g, kind .. g, on and g == (glow or ""), at, way) end
  end
  local asked = {}
  local function lights(v, id)
    if not asked[id] then asked[id] = true core_vehicleBridge.registerValueChangeNotification(v, "lowhighbeam") end
    local x = core_vehicleBridge.getCachedVehicleData(id, "lowhighbeam")
    return x and x ~= 0 and x ~= false
  end
  throwOne = function(k, kind, on, at, way)
    if not on and not jets[k] then return end
    local o = jet(k, kind)
    if active[k] ~= on then active[k] = on o:setField("active", 0, on and "1" or "0") end
    if not on then return end
    local fast = way:length()
    local z = way / math.max(fast, 0.01)
    local x = z:cross(math.abs(z.z) > 0.95 and vec3(0, 1, 0) or UP):normalized()
    aim:setColumn(0, x)
    aim:setColumn(1, z:cross(x))
    aim:setColumn(2, z)
    aim:setPosition(at)
    o:setTransform(aim)
    o:setField("velocity", 0, string.format("%.1f", fast))
  end
  -- Up to four wheels of a car, the outermost ones: every further one only follows in their tracks.
  local wheelsOf = {}
  local function rightOf(v) return vec3(v:getDirectionVector()):cross(vec3(v:getDirectionVectorUp())):normalized() end
  local function wheels(v, id)
    local w = wheelsOf[id]
    if w then return w end
    w = {}
    local all, ahead, side = {}, vec3(v:getDirectionVector()), rightOf(v)
    for i = 0, (v:getWheelCount() or 0) - 1 do
      local n = v:getWheelAxisNodes(i)
      if n and n[1] and n[2] then
        local p = (vec3(v:getNodePosition(n[1])) + vec3(v:getNodePosition(n[2]))) * 0.5
        all[#all + 1] = { a = n[1], b = n[2], x = p:dot(side), y = p:dot(ahead) }
      end
    end
    for _, c in ipairs({ { -1, 1 }, { 1, 1 }, { -1, -1 }, { 1, -1 } }) do
      local best, much
      for _, n in ipairs(all) do
        local k = n.x * c[1] * 3 + n.y * c[2]
        if not much or k > much then best, much = n, k end
      end
      w[#w + 1] = best and { a = best.a, b = best.b, side = c[1], front = c[2] > 0 }
    end
    wheelsOf[id] = w
    return w
  end
  -- A look to one side of a car, just above the road: the kerb or wall found there, if there is one near.
  local function wallBeside(t, key, from, way)
    local d = castRayStatic(from, way, 7)
    local was = t[key]
    t[key] = d and d > 0.25 and d < 7 and from + way * d or nil
    local now = t[key]
    return was and now and was:distance(now) > 0.001 and was:distance(now) < 1.6 and was or nil, now
  end
  local NOWAY, still, poolAt = "0 0 0 0", 99, nil
  local doused, dousing, douseRun = 0, 0, 0
  -- Tells the water where every tyre rolled since the last frame, and throws up spray where one meets a puddle.
  -- What the water under your own wheels does to the car is worked out in the car itself, see convoyWater.lua.
  local feltAt, felt = 0, false
  local function feelWater(v, under)
    if clock < feltAt or #under == 0 and not felt then return end
    feltAt, felt = clock + 0.05, #under > 0
    v:queueLuaCommand("if not convoyWater then extensions.load('convoyWater') end convoyWater.deep(" .. table.concat(under, ",") .. ")")
  end
  local function driving(eye, dt)
    if dt <= 0 then
      -- The game stands still, and so does the water.
      if poolAt then pond:setShaderConst("$passing", string.format("0 %f %f 0", flood, rain)) pond:setShaderConst("$pool", string.format("%d %d %d %d", poolAt.x, poolAt.y, poolAt.x, poolAt.y)) end
      for i = 0, 3 do pond:setShaderConst("$press" .. i, NOWAY) end
      for i = 0, 7 do pond:setShaderConst("$wall" .. i, NOWAY) end
      pond:setShaderConst("$shove", NOWAY)
      return
    end
    local cx, cy = math.floor(eye.x / 0.125), math.floor(eye.y / 0.125)
    poolAt = poolAt or { x = cx + 9999, y = cy }
    local mx, my = (cx) * 0.125, (cy) * 0.125
    pond:setShaderConst("$pool", string.format("%d %d %d %d", cx, cy, poolAt.x, poolAt.y))
    pond:setShaderConst("$passing", string.format("%f %f %f 0", math.min(dt, 0.045), flood, rain))
    poolAt.x, poolAt.y = cx, cy
    local near, seen = {}, {}
    for _, v in ipairs(getAllVehicles()) do
      if v:getActive() then
        local p = v:getPosition()
        local d = p:distance(eye)
        if d < 80 then near[#near + 1] = { v = v, id = v:getID(), d = d, p = vec3(p), going = vec3(v:getVelocity()) } seen[v:getID()] = true end
      end
    end
    for id in pairs(tracks) do if not seen[id] then tracks[id], wheelsOf[id], asked[id] = nil, nil, nil end end
    table.sort(near, function(a, b) return a.d < b.d end)
    if #near > 0 then tint() end
    local shoves, stirring, walls, under = { 0, 0, 0, 0 }, false, {}, {}
    local mine = getPlayerVehicle(0)
    local own, facing = mine and mine:getID(), mine and vec3(mine:getDirectionVector())
    local dark = daylight() < 0.7
    -- Water flying at the driver's eyes: how close it is, and only what is ahead.
    local function hits(at, much, reach)
      local d = at - eye
      if facing and d:dot(facing) > 0.5 then doused = math.max(doused, much * clamp(1.25 - d:length() / reach, 0, 1)) end
    end
    if dark then for i = 1, math.min(8, #near) do near[i].lit = lights(near[i].v, near[i].id) end end
    local function glowAt(at, id)
      for i = 1, math.min(8, #near) do
        local o = near[i]
        if o.lit and o.id ~= id then
          local d = at - o.p
          local far = d:length()
          if far < 38 and d:dot(vec3(o.v:getDirectionVector())) > far * 0.93 then return "Lit" end
        end
      end
    end
    for i = 1, 4 do
      local c = near[i]
      local hard = { 0, 0, 0, 0 }
      local spray = {}
      local back, mid, long, way, side, landed
      if c then
        c.fast = c.going:length()
        way = c.going / math.max(c.fast, 0.01)
        local t = tracks[c.id] or {}
        tracks[c.id] = t
        local upright = vec3(c.v:getDirectionVectorUp()).z > 0.6
        side = rightOf(c.v)
        side.z = 0
        side = side:normalized()
        for k, w in ipairs(wheels(c.v, c.id)) do
          local at = c.p + (vec3(c.v:getNodePosition(w.a)) + vec3(c.v:getNodePosition(w.b))) * 0.5
          local was, cell = t[k], cellOf(at)
          t[k] = at
          if w.front then
            local n = (i - 1) * 2 + (w.side > 0 and 1 or 0)
            local a, b
            if wet > 0.3 and upright and c.fast > 1 and c.d < 45 then a, b = wallBeside(t, "wall" .. w.side, at - UP * 0.24, side * w.side) else t["wall" .. w.side] = nil end
            walls[n] = a and string.format("%f %f %f %f", a.x - mx, a.y - my, b.x - mx, b.y - my)
          end
          local moved = was and was:distance(at) or 0
          -- How high the axle sits when the tyre stands on the road is learned per wheel. Any higher and it is in the air.
          local gap = at.z - be:getSurfaceHeightBelow(at + UP * 0.1)
          t.low = t.low or {}
          t.low[k] = math.min(gap, (t.low[k] or gap) + dt * 0.02)
          local down = gap < t.low[k] + 0.16
          if down then landed = true end
          -- On the ground, out in the open, and not carried off by a reset.
          if down and upright and moved > 0.0005 and moved < 6 and (not cell or cell.open and (not cell.z or at.z - cell.z < 1.1)) then
            local deep = math.max(puddle(at.x, at.y) * 0.7, cell and cell.z and flood * (0.2 + 0.8 * cell.flat) or 0)
            hard[k] = clamp(c.fast / 14, 0, 1) * wet
            if c.id == own then
              local metres = math.max(0.035 * puddle(at.x, at.y), cell and cell.z and flood * (0.05 + 0.23 * cell.flat) or 0)
              if metres > 0.004 then under[#under + 1] = string.format("%d,%d,%.3f,%d", w.a, w.b, metres, w.front and 1 or 0) end
            end
            stirring = true
            pond:setShaderConst("$tyre" .. ((i - 1) * 4 + k - 1), string.format("%f %f %f %f", was.x - mx, was.y - my, at.x - mx, at.y - my))
            local throwing = deep * clamp((c.fast - 3) / 12, 0, 1)
            if throwing > 0.12 then spray[k] = { at = at, out = w.side, front = w.front, much = math.min(1, throwing) } end
          end
        end
        mid, long = vec3(be:getObjectOOBBCenterXYZ(c.id)), vec3(be:getObjectOOBBHalfAxisXYZ(c.id, 1))
        if long:dot(way) < 0 then long = long * -1 end
        local here = cellOf(mid)
        back = landed and upright and wet > 0.3 and c.fast > 8 and (not here or here.open)
        -- In a flooded street the bumper pushes a swell along.
        if landed and upright and flood > 0.2 and c.fast > 1 and here and here.open and here.z then
          local wide = side * vec3(be:getObjectOOBBHalfAxisXYZ(c.id, 0)):length() * 0.75
          local tip = mid + long * 0.95
          shoves[i] = flood * here.flat * clamp(c.fast / 12, 0, 1)
          -- Diving into deep water throws it over your own bonnet, once.
          if c.id == own then
            t.used = mix(t.used or 0, shoves[i], math.min(1, dt * 0.8))
            doused = math.max(doused, clamp((shoves[i] - t.used - 0.35) * 1.8, 0, 1))
          end
          pond:setShaderConst("$nose" .. (i - 1), string.format("%f %f %f %f", tip.x - wide.x - mx, tip.y - wide.y - my, tip.x + wide.x - mx, tip.y + wide.y - my))
        end
      end
      pond:setShaderConst("$press" .. (i - 1), string.format("%f %f %f %f", hard[1], hard[2], hard[3], hard[4]))
      -- The front tyres squeeze the water out sideways, low and flat, and it stays behind as the car moves on. The rear
      -- ones run in the groove the front ones left and only throw up what they carry round with them.
      local push = c and math.min(c.fast, 30)
      local behind = dark and c and (glowAt(mid - long * 1.6, c.id) or c.lit and "Red") or ""
      for k = 1, 4 do
        local s = spray[k]
        local at = s and s.at - UP * 0.22 + side * (s.out * 0.12)
        local out = s and (s.front and side * (s.out * 0.31) + UP * 0.36 + way * 0.22 or side * (s.out * 0.09) + UP * 0.24 + way * 0.4) * (push * (0.55 + 0.45 * s.much) * (0.72 + 0.56 * lumps(clock * 9 + k * 17, i * 5)))
        local glow = s and dark and (s.front and (glowAt(at, c.id) or "") or behind) or ""
        throw(i .. "s" .. k, "ConvoySheetJet", s and (s.front or s.much > 0.5) and true or false, at, out, glow)
        throw(i .. "v" .. k, "ConvoyVeilJet", s and true or false, at, out and out * 0.8, glow)
        if s and c.id ~= own then hits(at + out * 0.3, s.much, 8) end
      end
      throw(i .. "b", "ConvoyMistJet", back or false, back and mid - long * 0.95 - UP * 0.35, back and (UP * 0.07 + way * 0.35) * push, behind)
      if back and c.id ~= own then hits(mid - long * 1.5, 0.3 * wet, 11) end
    end
    for i = 0, 7 do pond:setShaderConst("$wall" .. i, walls[i] or NOWAY) end
    if mine then feelWater(mine, under) end
    pond:setShaderConst("$shove", string.format("%f %f %f %f", shoves[1], shoves[2], shoves[3], shoves[4]))
    -- Once everything has calmed down the water needs no more working out.
    still = stirring and 0 or still + dt
    local alive = still < 12
    if pond:isEnabled() ~= alive then
      if alive then pond:enable() poolAt = nil else pond:disable() end
      film:setShaderConst("$churned", alive and "1" or "0")
    end
  end

  -- ---------------------------------------------------------------- drops and thunder
  local boltAt, thunderAt, flash, lastClap = nil, nil, 0, nil
  -- Every drop checks what it hits, so a slow computer gets fewer of them.
  local many, pace = 1, 1 / 60
  local function pour(dt)
    pace = pace + (math.min(dt, 0.2) - pace) * 0.02
    many = clamp(many + (pace > 1 / 27 and -0.1 or pace < 1 / 40 and 0.05 or 0) * dt, 0.35, 1)
    if rain > 0 and not (drops and scenetree.findObjectById(drops)) then
      make("ConvoySplashes", "PrecipitationData", { { "dropTexture", 0, ART .. "streak.png" }, { "dropsPerSide", 0, "1" }, { "splashTexture", 0, "art/shapes/particles/Particle_rain_splash.dds" }, { "splashesPerSide", 0, "2" } })
      local o = createObject("Precipitation")
      for k, v in pairs({ dataBlock = "ConvoySplashes", numDrops = "800", boxWidth = "10", boxHeight = "8", dropSize = "0.1", splashSize = "0.055", splashMS = "200", minSpeed = "1.4", maxSpeed = "2",
        doCollision = "1", hitVehicles = "1", followCam = "1", rotateWithCamVel = "1" }) do o:setField(k, 0, v) end
      o.canSave = false
      o:registerObject("")
      drops = o:getID()
    end
    local o = drops and scenetree.findObjectById(drops)
    if o then if rain > 0 then o:setPercentage(rain * many * daylight()) else drop(drops) drops = nil end end
  end
  local function thunder(dt)
    flash = math.max(0, flash - dt * 7)
    if level < 3.5 or rain < 0.7 then boltAt = nil return end
    boltAt = boltAt or clock + 6 + math.random() * 15
    if clock > boltAt then
      local far = math.random()
      flash, thunderAt, boltAt = 2.6 - 1.8 * far, { at = clock + 0.3 + far * 3.5, near = far < 0.4, loud = 1 - far * 0.5 }, clock + 14 + math.random() * 30
    end
    if thunderAt and clock > thunderAt.at then
      -- Never the same clap twice in a row.
      local claps, clap = thunderAt.near and { "thunder1", "thunder2", "thunder3" } or { "far1", "far2", "thunder3" }
      repeat clap = claps[math.random(#claps)] until clap ~= lastClap
      lastClap = clap
      Engine.Audio.playOnce("AudioGui", ART .. clap .. ".ogg", { volume = thunderAt.loud * (sitting(core_camera.getPosition()) and 0.7 or 1) })
      thunderAt = nil
    end
  end

  -- ---------------------------------------------------------------- drops on the camera and the windows
  local lens, lensWet, lensRun = nil, 0, 0
  local last, going, fallen, under = nil, vec3(0, 0, 0), 0, 0
  local WIND = vec3(1.1, 0.5, 0)
  local wiperOf, blade, passed = nil, nil, {}
  local LAMP, lampOf = 5, nil
  local function buildLens()
    make("ConvoyDropsShader", "ShaderData", { { "DXComputShaderName", 0, "shaders/convoy/drops-@SHADERS@.cs.hlsl" }, { "pixVersion", 0, "5.0" } })
    make("ConvoyDropsState", "GFXStateBlockData", { { "zDefined", 0, "1" }, { "zEnable", 0, "0" }, { "zWriteEnable", 0, "0" }, { "samplersDefined", 0, "1" },
      { "samplerStates", 0, "SamplerClampLinear" }, { "samplerStates", 1, "SamplerClampPoint" }, { "samplerStates", 2, "SamplerClampPoint" } })
    lens = make("ConvoyDrops", "PostEffect", { { "isEnabled", 0, "0" }, { "allowReflectPass", 0, "0" }, { "renderTime", 0, "PFXAfterBin" }, { "renderBin", 0, "UpscaleDispatch" }, { "renderPriority", 0, "0.05" },
      { "shader", 0, "ConvoyDropsShader" }, { "stateBlock", 0, "ConvoyDropsState" }, { "texture", 0, "$backBuffer" }, { "texture", 1, "#prepass[RT0]" }, { "texture", 2, "#prepass[Depth]" }, { "target", 0, "$backBuffer" } })
  end
  local above = 2
  -- The street lamps of the map, looked up once, so mist and rain can glow around the nearest ones at night.
  local STREET, BEAM = 1, 0.35
  local lamps, waiting, near, nearAt = nil, {}, {}, 0
  local function streets(eye)
    if not lamps then
      lamps, waiting = {}, {}
      for _, class in ipairs { "PointLight", "SpotLight" } do
        for _, name in ipairs(scenetree.findClassObjects(class) or {}) do waiting[#waiting + 1] = { name, class } end
      end
    end
    -- A map can have thousands. A few each frame, so nobody notices.
    for _ = 1, math.min(60, #waiting) do
      local name, class = unpack(table.remove(waiting))
      local o = scenetree.findObject(name)
      if o then
        local r, g, b = tostring(o:getField("color", 0)):match("(%S+) (%S+) (%S+)")
        local power = (tonumber(o:getField("brightness", 0)) or 0) * (class == "PointLight" and 4 * math.pi or 1)
        local reach = tonumber(o:getField(class == "SpotLight" and "range" or "radius", 0)) or 15
        if r and power > 0.01 and reach > 6 then lamps[#lamps + 1] = { id = o:getID(), at = vec3(o:getPosition()), r = r * power, g = g * power, b = b * power, reach = reach, down = class == "SpotLight" and 1 or 0 } end
      end
    end
    if clock > nearAt then
      nearAt, near = clock + 0.25, {}
      for _, l in ipairs(lamps) do
        l.far = l.at:squaredDistance(eye)
        if l.far < 160 * 160 then near[#near + 1] = l end
      end
      table.sort(near, function(a, b) return a.far < b.far end)
      for i = #near, 1, -1 do local o = i < 14 and scenetree.findObjectById(near[i].id) if i < 14 and not (o and o.isEnabled) or i >= 14 then table.remove(near, i) end end
    end
    -- The last of the eight is always faded out, so none ever pops in.
    local cut = near[9] and near[9].at:distance(eye) or 160
    for i = 1, 8 do
      local l = near[i]
      local d = l and l.at - eye
      local k = l and STREET * (1 - soft(cut * 0.7, cut, d:length())) or 0
      lens:setShaderConst("$lamp" .. i - 1, l and string.format("%f %f %f %d", d.x, d.y, d.z, l.down) or "0 0 0 0")
      lens:setShaderConst("$tint" .. i - 1, l and string.format("%f %f %f %f", l.r * k, l.g * k, l.b * k, l.reach) or "0 0 0 0")
    end
  end
  local function windows(dt)
    local eye = core_camera.getPosition()
    local inside = sitting(eye)
    -- Under a roof or a bridge nothing new lands on the glass.
    local open = rain > 0.02 and castRayStatic(eye + UP * (inside and 1.5 or 0.2), UP, 60) >= 60
    lensWet = toward(lensWet, open and math.min(1, 0.3 + rain) or 0, dt / (open and 3 or 6))
    under = toward(under, open and 1 or 0, dt * 2)
    if lensWet <= 0 and grey <= 0 and mist <= 0 then if lens and lens:isEnabled() then lens:disable() end return end
    if not lens then buildLens() end
    if not lens:isEnabled() then lens:enable() end
    local veh = getPlayerVehicle(0)
    lensRun = lensRun + dt * (1 + (veh and veh:getVelocity():length() or 0) * 0.08)
    -- A splash lands at once and takes a few seconds to run off, faster with the wind of driving.
    if not inside then doused = 0 end
    dousing = doused > dousing and mix(dousing, doused, math.min(1, dt * 14)) or toward(dousing, 0, dt * (0.3 + going:length() * 0.012))
    douseRun = (douseRun + dt * (0.5 + dousing * 2.2)) % 900
    doused = 0
    lens:setShaderConst("$dousing", string.format("%f %f 0 0", inside and dousing or 0, douseRun))
    local size = core_camera.getScreenSize and core_camera.getScreenSize()
    local im = ui_imgui and ui_imgui.GetMainViewport and ui_imgui.GetMainViewport()
    local shape = size and size.x / size.y or im and im.Size.x / im.Size.y or 16 / 9
    lens:setShaderConst("$dropState", string.format("%f %f %f %d", lensWet, clock % 3600, lensRun % 3600, inside and 1 or 0))
    -- Rain comes at you when you move. A jump of the camera is not a movement.
    local moved = last and dt > 0 and (eye - last) / dt or vec3(0, 0, 0)
    last = vec3(eye)
    if moved:length() < 120 then going = going + (moved - going) * math.min(1, dt * 6) end
    local fall = WIND * (0.6 + rain) - going - UP * 8.5
    local speed = fall:length()
    fall = fall / speed
    fallen = (fallen + speed * dt) % 4000
    lens:setShaderConst("$skyState", string.format("%f %f %f %f", grey, 0.0008 * grey + 0.002 * rain, clock % 3600, 1 - daylight()))
    -- How high the camera stands above the ground: mist is a thing of the lowest few metres.
    local ground = be:getSurfaceHeightBelow(eye)
    if ground > -1e6 then above = mix(above, clamp(eye.z - ground, 0, 300), math.min(1, dt * 1.5)) end
    local sky = string.format("%f %f %f 0", gloom, mist, above)
    lens:setShaderConst("$heaven", sky)
    if film then film:setShaderConst("$heaven", sky) end
    lens:setShaderConst("$sunWhere", string.format("%f %f 0 0", eye.x % 8192, eye.y % 8192))
    local s = old.sun
    local turn, high = s and math.rad(tonumber(s:getField("azimuth", 0)) or 0) or 0, s and math.rad(tonumber(s:getField("elevation", 0)) or 45) or 0.8
    lens:setShaderConst("$sunWay", string.format("%f %f %f %f", math.sin(turn) * math.cos(high), math.cos(turn) * math.cos(high), math.sin(high), (1 - grey) * daylight()))
    lens:setShaderConst("$rainFall", string.format("%f %f %f %f", fall.x, fall.y, fall.z, fallen))
    lens:setShaderConst("$rainLook", string.format("%f %f 0.0011 0", math.sqrt(rain) * 0.75 * under, clamp(speed * 0.028, 0.2, 0.8)))
    -- At night the rain shows where the headlights reach.
    local lamp = "0 0 0 0"
    if daylight() < 0.9 then streets(eye) lens:setShaderConst("$beamPower", string.format("%f 0 0 0", BEAM)) end
    if veh and (rain > 0 or mist > 0) and daylight() < 0.9 then
      local id = veh:getID()
      if lampOf ~= id then lampOf = id core_vehicleBridge.registerValueChangeNotification(veh, "lowhighbeam") end
      local lit = core_vehicleBridge.getCachedVehicleData(id, "lowhighbeam")
      if lit and lit ~= 0 then
        local way = vec3(veh:getDirectionVector())
        local at = vec3(be:getObjectOOBBCenterXYZ(id)) + way * vec3(be:getObjectOOBBHalfAxisXYZ(id, 1)):length() * 0.9 - eye
        lamp = string.format("%f %f %f %f", at.x, at.y, at.z, LAMP * (1 - daylight()))
        lens:setShaderConst("$lampWay", string.format("%f %f %f 0", way.x, way.y, way.z))
      end
    end
    lens:setShaderConst("$lampAt", lamp)
    -- The Animated Wipers mod tells where its blades are. Eight points along their way remember when one last came by.
    if inside and veh then
      local id = veh:getID()
      if wiperOf ~= id then wiperOf, blade = id, nil core_vehicleBridge.registerValueChangeNotification(veh, "wiperVal") end
      local at = core_vehicleBridge.getCachedVehicleData(id, "wiperVal")
      for i = 1, 8 do
        passed[i] = math.min(999, (passed[i] or 999) + dt)
        local x = (i - 1) / 7
        if at and blade and math.abs(at - blade) > 1e-4 and x >= math.min(at, blade) - 0.02 and x <= math.max(at, blade) + 0.02 then passed[i] = 0 end
      end
      blade = at
      lens:setShaderConst("$wipeA", string.format("%f %f %f %f", passed[1], passed[2], passed[3], passed[4]))
      lens:setShaderConst("$wipeB", string.format("%f %f %f %f", passed[5], passed[6], passed[7], passed[8]))
    end
    if inside and veh then
      local ahead, up = vec3(veh:getDirectionVector()):normalized(), vec3(veh:getDirectionVectorUp()):normalized()
      local right = ahead:cross(up):normalized()
      local box = veh:getSpawnWorldOOBB()
      local half, off = box:getHalfExtents().x * 0.9, (eye - box:getCenter()):dot(right)
      lens:setShaderConst("$cabinSize", string.format("%f %f 1.3 %f", half + off, half - off, shape))
      for k, d in pairs({ carRight = right, carAhead = ahead, carUp = up }) do lens:setShaderConst("$" .. k, string.format("%f %f %f 0", d.x, d.y, d.z)) end
    else lens:setShaderConst("$cabinSize", string.format("1 1 1 %f", shape)) end
  end

  -- ---------------------------------------------------------------- everything wet, puddles included
  -- The moving water: one step writes the new state, the next keeps a copy for the frame after.
  local function buildPond()
    make("ConvoyWaterState", "GFXStateBlockData", { { "zDefined", 0, "1" }, { "zEnable", 0, "0" }, { "zWriteEnable", 0, "0" }, { "samplersDefined", 0, "1" }, { "samplerStates", 0, "SamplerWrapPoint" } })
    local file = "shaders/convoy/water-@SHADERS@.cs.hlsl"
    make("ConvoyWaterShader", "ShaderData", { { "DXComputShaderName", 0, file }, { "pixVersion", 0, "5.0" } })
    make("ConvoyKeepShader", "ShaderData", { { "DXComputShaderName", 0, file }, { "pixVersion", 0, "5.0" }, { "defines", 0, "KEEP=1" } })
    local function step(name, shader, from, to)
      return { { "isEnabled", 0, "0" }, { "allowReflectPass", 0, "0" }, { "renderTime", 0, "PFXBeforeBin" }, { "renderBin", 0, "ObjTranslucentBin" }, { "renderPriority", 0, "7" }, { "shader", 0, shader }, { "stateBlock", 0, "ConvoyWaterState" },
        { "texture", 0, from }, { "target", 0, to }, { "targetSize", 0, "768 768" }, { "targetFormat", 0, "GFXFormatR16G16B16A16F" }, { "targetClear", 0, "PFXTargetClear_OnCreate" } }
    end
    pond = make("ConvoyWater", "PostEffect", step("ConvoyWater", "ConvoyWaterShader", "#convoyWaterOld", "#convoyWater"))
    local keep = make("ConvoyKeep", "PostEffect", step("ConvoyKeep", "ConvoyKeepShader", "#convoyWater", "#convoyWaterOld"))
    keep:setField("isEnabled", 0, "1")
    pond:add(keep)
  end
  local function buildFilm()
    make("ConvoyWetShader", "ShaderData", { { "DXComputShaderName", 0, "shaders/convoy/wet-@SHADERS@.cs.hlsl" }, { "pixVersion", 0, "5.0" } })
    make("ConvoyWetState", "GFXStateBlockData", { { "zDefined", 0, "1" }, { "zEnable", 0, "0" }, { "zWriteEnable", 0, "0" }, { "samplersDefined", 0, "1" },
      { "samplerStates", 0, "SamplerClampLinear" }, { "samplerStates", 1, "SamplerClampPoint" }, { "samplerStates", 2, "SamplerClampPoint" }, { "samplerStates", 3, "SamplerClampPoint" }, { "samplerStates", 4, "SamplerWrapLinear" } })
    -- Before the fog, so far puddles sink into it, and before anything see-through is drawn.
    film = make("ConvoyWet", "PostEffect", { { "isEnabled", 0, "0" }, { "allowReflectPass", 0, "0" }, { "renderTime", 0, "PFXBeforeBin" }, { "renderBin", 0, "ObjTranslucentBin" }, { "renderPriority", 0, "6" },
      { "shader", 0, "ConvoyWetShader" }, { "stateBlock", 0, "ConvoyWetState" }, { "texture", 0, "$backBuffer" }, { "texture", 1, "#prepass[RT0]" }, { "texture", 2, "#prepass[Depth]" }, { "texture", 4, "#convoyWater" }, { "target", 0, "$backBuffer" } })
    buildPond()
  end
  local NONE = { "0 0 0 9", "0 0 0 9", "0 0 0 9" }
  local AXES = { "x", "y", "z" }
  local function carBoxes(eye)
    local list = {}
    for _, v in ipairs(getAllVehicles()) do
      if v:getActive() then list[#list + 1] = { id = v:getID(), d = v:getPosition():distance(eye) } end
    end
    table.sort(list, function(a, b) return a.d < b.d end)
    for i = 1, 6 do
      local c = list[i]
      for k = 0, 2 do
        local s = NONE[1]
        if c and c.d < 80 then
          local mid, axis = vec3(be:getObjectOOBBCenterXYZ(c.id)), vec3(be:getObjectOOBBHalfAxisXYZ(c.id, k))
          -- A little higher than the ground it stands on, or the road below would count as car.
          if k == 2 then axis = axis * 0.92 mid = mid + axis * 0.1 end
          axis = axis / math.max(axis:squaredLength(), 0.01)
          s = string.format("%f %f %f %f", axis.x, axis.y, axis.z, (eye - mid):dot(axis))
        end
        film:setShaderConst("$car" .. (i - 1) .. AXES[k + 1], s)
      end
    end
  end
  local function soak(dt, simDt)
    if wet <= 0 then if film and film:isEnabled() then film:disable() pond:disable() still = 99 end return end
    if not film then buildFilm() end
    if not film:isEnabled() then film:enable() end
    local eye = core_camera.getPosition()
    film:setShaderConst("$wetState", string.format("%f %f %f %f", wet, flood, rain, clock % 1000))
    local v = getPlayerVehicle(0)
    local d = v and sitting(eye) and v:getDirectionVector()
    film:setShaderConst("$seat", d and string.format("%f %f %f 1", d.x, d.y, d.z) or "0 0 0 0")
    mapping(eye)
    carBoxes(eye)
    driving(eye, simDt or dt)
  end

  -- ---------------------------------------------------------------- start, stop and every frame
  local function begin()
    local s, info, clouds = core_environment.getState() or {}, scenetree.theLevelInfo, first("CloudLayer")
    old = { sCloud = s.cloudCover, sFog = s.fogDensity, sDrops = s.numOfDrops, fog = info and info.fogDensity, cloud = clouds and clouds.coverage, high = clouds and clouds.altitudeKm, tall = clouds and clouds.height, clouds = clouds, sun = first("ScatterSky") }
    on, shownGrey, shownMist, stormy = true, -1, -1, false
  end
  -- gone: the map is already closing, so its things need no repair.
  function W.reset(gone)
    if on then
      level, grey, mist, gloom, rain, wet, flood, flash = 0, 0, 0, 0, 0, 0, 0, 0
      if not gone then
        look()
        slip(true)
        for _, r in ipairs(roads or {}) do if wetShown ~= 0 or #todo > 0 then paint(r, 0) end end
      end
      local e = exposure()
      if e then e.exposureBiasEV = tonumber(settings.getValue("GraphicEVCompensation", 0)) or 0 end
      drop(drops)
    end
    -- The shaders stay for the next rain, unless the map goes.
    for _, n in ipairs({ "ConvoyDrops", "ConvoyWet", "ConvoyWater", "ConvoyKeep", "ConvoyDropsShader", "ConvoyWetShader", "ConvoyWaterShader", "ConvoyKeepShader" }) do
      local o = scenetree.findObject(n)
      if o and o.disable and n ~= "ConvoyKeep" then o:disable() end
      if o and gone then o:delete() end
    end
    if gone then lens, film, pond = nil, nil, nil end
    lensWet, doused, dousing, asked = 0, 0, 0, {}
    level, auto, live, on, heard, grey, mist, rain, wet, flood, gloom = 0, false, false, false, false, 0, 0, 0, 0, 0, 0
    roads, look4, todo, wetShown, grip, gripShown, drops, boltAt, thunderAt = nil, nil, {}, 0, nil, 0, nil, nil, nil
    roads2, cells, mapAt, mapTurn, tracks, wheelsOf, active, poolAt, still = nil, {}, {}, 0, {}, {}, {}, nil, 99
    for _, id in pairs(jets) do drop(id) end
    jets, sheet = {}, nil
  end
  local sayAt
  local function change(x, tell)
    if x == level then return end
    level = x
    if tell then sayAt = clock + 1.5 end
  end
  function W.name() return STOPS[math.floor(level + 0.5) + 1].name end
  -- Set by hand, which follows the slider at once, or left to change by itself, which takes its time.
  function W.set(x)
    if x == "auto" then auto, autoAt, live = true, 0, false return end
    x = tonumber(x)
    if x and x == x then auto, live = false, true change(clamp(x, 0, 4)) end
  end
  function W.view() return { level = level, name = W.name(), auto = auto } end
  function W.share(s) s.rain, s.live, s.grey, s.mist, s.wet, s.flood = level, live and 1 or 0, grey, mist, wet, flood end
  function W.hear(s)
    local x = tonumber(s.rain)
    if not x or x ~= x then return end
    auto, live = false, s.live == 1
    change(clamp(x, 0, 4), true)
    local function own(k) return clamp(tonumber(s[k]) or 0, 0, 1) end
    if not heard and x > 0 or math.abs(own("wet") - wet) > 0.35 or math.abs(own("flood") - flood) > 0.35 then
      grey, mist, wet, flood = own("grey"), own("mist"), own("wet"), own("flood")
      if grey > 0.7 then rain = at(level).rain end
    end
    heard = true
  end
  function W.update(dt, simDt)
    clock = clock + dt
    if auto and clock > autoAt then
      if autoAt > 0 or level == 0 then change(level > 0 and math.random() < 0.5 and 0 or math.random(1, 4), true) end
      autoAt = clock + 150 + math.random() * 240
    end
    if sayAt and clock > sayAt then sayAt = nil ui_message("Weather: " .. W.name(), 4, "convoyweather", "weather") end
    -- Built while the map is still coming up, so the first rain does not make the game stop for a moment.
    if not film and getPlayerVehicle(0) then buildFilm() if not lens then buildLens() end end
    if not on then if level == 0 then return end begin() end
    local k, fast = at(level), live and 9 or 1
    -- The clouds come first and leave last.
    grey = toward(grey, rain > 0.02 and math.max(k.grey, 0.75) or k.grey, dt * fast / 22)
    mist = toward(mist, k.mist, dt * fast / 22)
    gloom = toward(gloom, k.gloom, dt * fast / 25)
    rain = toward(rain, grey > k.grey - 0.1 and k.rain or 0, dt * fast / 25)
    wet = toward(wet, rain >= k.rain - 0.05 and k.wet or 0, dt * (live and 5 or 1) / (wet < k.wet and 45 or 100))
    flood = toward(flood, rain > 0.5 and k.flood or 0, dt * (live and 4 or 1) / 50)
    thunder(dt)
    look(flash)
    pour(dt)
    windows(dt)
    soak(dt, simDt)
    shine()
    slip()
    if level == 0 and grey + mist + gloom + rain + wet + flood + lensWet == 0 and #todo == 0 and wetShown == 0 then
      local a, h, l = auto, heard, live
      W.reset()
      auto, heard, live = a, h, l
    end
  end
  function W.test(l, w, f) level, live = l, true local k = at(l) grey, mist, gloom, rain, wet, flood = k.grey, k.mist, k.gloom, k.rain, w or k.wet, f or k.flood end
  function W.now() return { level = level, grey = grey, rain = rain, wet = wet, flood = flood, roads = roads and #roads, left = #todo, map = mapAt.next } end
  return W
end
