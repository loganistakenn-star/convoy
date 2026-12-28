// Convoy: falling rain, and drops on the camera, or on the windows when you sit in the car. Those bend the picture behind.
#define PFX_COMPUTE 1
#include "shaders/common/postFx/postFx.h.hlsl"

uniform_sampler2D(colorSampler, 0);
uniform_sampler2D(prepassSampler, 1);
uniform_sampler2D(depthSampler, 2);

cbuffer perDraw : register(b0)
{
    uniform float4 ambientSH9[9];
    uniform float4 heaven;      // see sky.h.hlsl
    uniform float4 sunWay;      // to the sun, and how much of it gets through
    uniform float4 sunWhere;    // where the camera is, for the banks of mist
    uniform float4 skyState;    // how closed the sky is, how thick the haze is, seconds, 1 at night
    uniform float4 dropState;   // how wet, seconds, seconds sped up by driving, 1 inside the car
    uniform float4 cabinSize;   // from the camera: left, right, ahead, picture shape
    uniform float4 wipeA;       // seconds since the wipers passed, in eight steps along their way
    uniform float4 wipeB;
    uniform float4 carRight;
    uniform float4 carAhead;
    uniform float4 carUp;
    uniform float4 rainFall;    // which way the rain comes, seen from the moving camera, and how far it has fallen
    uniform float4 lampAt;      // the headlights of your car, seen from the camera, and how bright
    uniform float4 lampWay;
    uniform float4 beamPower;
    // The eight nearest street lamps: where, seen from the camera, and 1 if it only shines down; colour and how far it reaches.
    uniform float4 lamp0; uniform float4 lamp1; uniform float4 lamp2; uniform float4 lamp3;
    uniform float4 lamp4; uniform float4 lamp5; uniform float4 lamp6; uniform float4 lamp7;
    uniform float4 tint0; uniform float4 tint1; uniform float4 tint2; uniform float4 tint3;
    uniform float4 tint4; uniform float4 tint5; uniform float4 tint6; uniform float4 tint7;
    uniform float4 rainLook;    // how much, how long a drop smears, size of a pixel at one metre
    uniform float4 dousing;     // water thrown against the windscreen: how much is on it, how far it has run down
    POSTFX_UNIFORMS
};

#include "shaders/common/postFx/postFxCompute.h.hlsl"
#include "shaders/convoy/sky.h.hlsl"

// Drops that sit still, fade and come back elsewhere. xy: which way the surface leans, z: how much of a drop is here.
float3 beads(float2 p, float seconds, float share)
{
    float2 cell = floor(p);
    float phase = dice(cell + 7.7).x + seconds * lerp(0.02, 0.07, dice(cell + 3.1).y);
    float4 r = dice(cell + floor(phase) * 17.0);
    float age = frac(phase);
    if (r.w > share) return 0;
    float size = lerp(0.1, 0.34, r.z * r.z) * smoothstep(0.0, 0.06, age) * (1.0 - smoothstep(0.75, 1.0, age));
    float2 d = frac(p) - 0.5 - (r.xy - 0.5) * 0.35;
    float turn = atan2(d.y, d.x);
    float far = length(d * float2(1.0, lerp(0.75, 1.0, r.x))) / max(size * (1.0 + 0.13 * sin(turn * 2.0 + r.x * 6.0) + 0.08 * sin(turn * 3.0 + r.y * 6.0)), 0.001);
    if (far >= 1.0) return 0;
    return float3(d / max(length(d), 0.001) * far * far, 1.0 - smoothstep(0.8, 1.0, far));
}

// Drops that run down and leave small ones behind.
float3 runners(float2 p, float seconds, float share)
{
    float column = floor(p.x);
    float4 r = dice(float2(column, 5.5));
    float fall = p.y - seconds * lerp(0.12, 0.35, r.x) - 0.12 * sin(seconds * 1.3 + r.y * 40.0) + r.z * 9.0;
    float4 s = dice(float2(column, floor(fall)));
    if (s.w > share) return 0;
    float side = 0.5 + (s.x - 0.5) * 0.5 + 0.06 * sin(p.y * 9.0 + s.y * 6.0);
    float2 d = float2(frac(p.x) - side, (frac(fall) - 0.8) * 1.6);
    float far = length(d * float2(1.0, d.y < 0.0 ? 0.6 : 1.0)) / 0.13;
    float3 head = far < 1.0 ? float3(d / 0.13 * far, 1.0 - smoothstep(0.75, 1.0, far)) : 0;
    float along = frac(fall);
    float2 t = float2(frac(p.x) - side, (frac(p.y * 7.0) - 0.5) / 5.0);
    float left = length(t) / (0.055 * smoothstep(0.05, 0.75, along));
    float3 tail = along < 0.76 && left < 1.0 ? float3(t / 0.055 * left, 1.0 - smoothstep(0.7, 1.0, left)) : 0;
    return head.z > tail.z ? head : tail;
}

// A splash of water that hits the windscreen whole: a thick wavy film that tears open and runs off. z: how much is here.
float filmHigh(float2 q) { return noise(q) * 0.62 + noise(q * float2(2.7, 2.1) + 19.0) * 0.38; }
float3 waterFilm(float2 p, float much, float run)
{
    float2 q = float2(p.x * 13.0 + 1.2 * noise(p * 5.0), p.y * 5.5 - run);
    float high = filmHigh(q);
    float here = smoothstep(0.0, 0.16, high - (0.82 - 0.95 * much));
    if (here <= 0.0) return 0;
    float2 lean = float2(filmHigh(q + float2(0.12, 0.0)), filmHigh(q + float2(0.0, 0.12))) - high;
    // Steepest at its torn edge, like any water on glass.
    return float3(clamp(lean * 6.0, -1.0, 1.0) * lerp(1.0, 0.65, here), here);
}

// How much of the rain is still on the glass where the wipers go, 1 where they never come. x, y: from the driver's eye,
// on the glass, in metres.
float wiped(float2 at, float middle)
{
    float fresh = 1.0;
    for (int k = 0; k < 2; k++)
    {
        float2 d = at - float2(middle + (k == 0 ? -0.62 : 0.06), -0.36);
        float far = length(d);
        if (far < 0.08 || far > 0.6 || d.y < 0.0) continue;
        float along = saturate(atan2(d.y, d.x) / 1.9) * 7.0;
        int i = int(along);
        float a = i < 4 ? wipeA[i] : wipeB[i - 4], b = i < 3 ? wipeA[i + 1] : wipeB[min(i - 3, 3)];
        float edge = smoothstep(0.6, 0.585, far) * smoothstep(0.08, 0.1, far) * smoothstep(1.92, 1.86, atan2(d.y, d.x));
        fresh = min(fresh, lerp(1.0, saturate(lerp(a, b, frac(along)) / 3.5), edge));
    }
    return fresh;
}

// Rain in the air, as rings of thin lines around the camera, each at its own distance and hidden by what stands closer.
// y: how much of it the headlights catch.
float2 falling(float3 ray, float away)
{
    float3 axis = rainFall.xyz;
    float3 a = normalize(cross(axis, float3(0.0, 1.0, 0.0)));
    float3 b = cross(axis, a);
    float along = dot(ray, axis);
    float across = max(length(ray - along * axis), 0.02);
    float turn = atan2(dot(ray, b), dot(ray, a)) / 6.2831853 + 0.5;
    float2 sum = 0.0;
    float apart = 1.3;
    for (int i = 0; i < 6; i++)
    {
        float reach = apart / across;
        if (reach < away)
        {
            float lanes = floor(6.2831853 * apart / (0.034 + 0.013 * apart));
            float lane = turn * lanes;
            float4 r = dice(float2(floor(lane), i * 13.0 + 1.0));
            float space = 1.1 + r.y;
            float down = (along / across * apart - rainFall.w * (0.85 + 0.3 * r.x)) / space + r.z * 50.0;
            float4 s = dice(float2(floor(lane) + 0.5, floor(down) + i * 71.0));
            if (s.w < rainLook.x)
            {
                float width = 6.2831853 * apart / lanes;
                float real = 0.0004 + 0.0008 * s.y * s.y;
                float seen = max(real, rainLook.z * reach * 0.75);
                float off = abs(frac(lane) - (0.2 + 0.6 * s.x)) * width;
                float part = frac(down) * space / rainLook.y;
                float trace = saturate(1.5 - off / seen) * smoothstep(0.0, 0.35, part) * (1.0 - smoothstep(0.6, 1.0, part));
                // The closest ones flash past the eye and are barely there.
                trace *= saturate(real / seen * 2.6) * lerp(0.3, 1.0, s.z) * saturate(0.4 + 0.2 * i);
                float3 d = ray * reach - lampAt.xyz;
                float far = max(length(d), 0.1);
                sum += trace * float2(1.0, lampAt.w > 0.0 ? smoothstep(0.86, 0.98, dot(d, lampWay.xyz) / far) / (1.0 + far * far * 0.05) : 0.0);
            }
        }
        apart *= 1.8;
    }
    return sum;
}

// Under a closed sky colours lose their warmth, and what is far away sinks into the grey.
float3 graded(float3 c, float3 look, float far, bool sky)
{
    float grey = skyState.x, gloom = heaven.x;
    float3 day = skyLight();
    // What shines by itself keeps its colour.
    float light = dot(c, float3(0.2126, 0.7152, 0.0722)), lamp = smoothstep(3.0, 1.2, light / max(day.g, 1e-6));
    c = lerp(c, light, lerp(0.2, 0.42, gloom) * grey * max(0.35, lamp));
    // Wet air is cool, and without sun the dark places are really dark.
    c *= lerp(1.0, float3(0.94, 1.0, 1.05) * clamp(pow(max(light / max(day.g * 0.3, 1e-6), 1e-3), 0.2), 0.6, 1.25), grey * lamp);
    // Heavy rain comes in veils that drift past, thicker here and thinner there.
    float veil = 1.0;
    if (rainLook.x > 0.05 && far > 20.0 && !sky)
    {
        float2 q = float2(atan2(look.y, look.x) * 7.0 + skyState.z * 0.16, look.z * 2.5 + skyState.z * 0.45);
        veil += (noise(q) * 0.6 + noise(q * float2(2.6, 1.4) + 9.0) * 0.4 - 0.5) * 1.5 * saturate(rainLook.x * 1.4) * smoothstep(20.0, 60.0, far);
    }
    float3 above = overcast(look, skyState.z);
    if (!sky && far > 40.0 && skyState.w < 0.9)
    {
        // The game's own haze is as bright as on a sunny day. A hill must never stand out white against a grey sky.
        // Tail lights and signals have a strong colour and stay as they are.
        float high = max(c.r, max(c.g, c.b)), tint = (high - min(c.r, min(c.g, c.b))) / max(high, 1e-6);
        float now = dot(c, float3(0.2126, 0.7152, 0.0722)), most = dot(above, float3(0.2126, 0.7152, 0.0722)) * 0.97;
        c *= lerp(1.0, min(1.0, most / max(now, 1e-6)), smoothstep(40.0, 130.0, far) * smoothstep(0.75, 0.4, tint) * grey * (1.0 - skyState.w));
    }
    c = lerp(c, above, sky ? 0.96 * grey : 1.0 - exp(-max(far - 20.0, 0.0) * skyState.y * veil));
    // Mist lies on the ground, thinner with every metre up, in banks that wander. Towards the sun it glows.
    if (heaven.y > 0.002)
    {
        const float DEEP = 22.0;
        float reach = sky ? 2500.0 : min(far, 2500.0), k = clamp(look.z * reach / DEEP, -6.0, 400.0);
        float amount = heaven.y * 0.02 * exp(-max(heaven.z, 0.0) / DEEP) * reach * (abs(k) < 0.001 ? 1.0 : (1.0 - exp(-k)) / k);
        // Looking up, the way through the mist is short, so the banks there are the ones close by.
        float along = min(min(reach, 220.0), DEEP / max(abs(look.z), 0.01)), bank = 0.0;
        for (int i = 0; i < 3; i++)
        {
            float2 w = sunWhere.xy + look.xy * along * (0.25 + 0.3 * i) + skyState.z * float2(0.9, 0.5);
            bank += noise(w * 0.021) * 0.65 + noise(w * 0.07 + 5.0) * 0.35;
        }
        amount *= 0.35 + 1.3 * smoothstep(0.25, 0.75, bank / 3.0);
        float sun = saturate(dot(look, sunWay.xyz));
        float3 glow = float3(1.0, 0.86, 0.66) * (pow(sun, 5.0) * 0.55 + pow(sun, 40.0) * 0.9) * sunWay.w;
        // Mist is lit from all sides, by the sun too: paler and greyer than the sky above it.
        float pale = dot(day, float3(0.2126, 0.7152, 0.0722));
        c = lerp(c, lerp(day, pale, 0.75) * (float3(0.97, 0.99, 1.0) * (1.1 + 1.3 * sunWay.w) + glow), 1.0 - exp(-amount));
    }
    return c;
}

// At night the mist takes its light from the lamps. How much of one street lamp's light reaches the eye along a look:
// everything between the eye and what it hits, worked out in one go.
float3 oneLamp(float4 at, float4 tint, float3 look, float far)
{
    if (tint.w <= 0.0) return 0;
    float along = dot(at.xyz, look), h = max(sqrt(max(dot(at.xyz, at.xyz) - along * along, 0.0)), 0.12);
    float sum = (atan((far - along) / h) + atan(along / h)) / h;
    // Lamps shine down. Above one there is only what the mist passes on.
    float down = (at.xyz - look * clamp(along, 0.0, far)).z / max(h, 0.5);
    return tint.rgb * sum * lerp(0.12, 1.0, smoothstep(-0.1, 0.7, down * at.w + 1.0 - at.w)) * exp(-h / tint.w);
}
float3 lampLight(float3 look, float far, float grain)
{
    far = min(far, 250.0);
    float3 sum = oneLamp(lamp0, tint0, look, far) + oneLamp(lamp1, tint1, look, far) + oneLamp(lamp2, tint2, look, far) + oneLamp(lamp3, tint3, look, far)
        + oneLamp(lamp4, tint4, look, far) + oneLamp(lamp5, tint5, look, far) + oneLamp(lamp6, tint6, look, far) + oneLamp(lamp7, tint7, look, far);
    // The beams of your own headlights.
    if (lampAt.w > 0.0)
    {
        // Steps are packed around the point closest to the lamps, where the light is, which keeps it free of speckles.
        float along = dot(lampAt.xyz, look), h = max(sqrt(max(dot(lampAt.xyz, lampAt.xyz) - along * along, 0.0)), 0.9), beam = 0.0;
        float from = atan(-along / h), to = atan((min(far, 60.0) - along) / h);
        for (int i = 0; i < 14; i++)
        {
            float3 d = look * (along + h * tan(lerp(from, to, (i + 0.35 + 0.3 * grain) / 14.0))) - lampAt.xyz;
            float r = max(length(d), 0.01);
            beam += smoothstep(0.86, 0.99, dot(d, lampWay.xyz) / r) * (1.0 - smoothstep(-0.02, 0.08, d.z / r)) * smoothstep(0.3, 2.5, r);
        }
        beam *= (to - from) / (h * 14.0);
        sum += float3(1.0, 0.95, 0.86) * beam * lampAt.w * beamPower.x;
    }
    return sum * (heaven.y * 0.02 + skyState.y) * 16.0;
}

PFX_NUMTHREADS
void main(uint3 id : SV_DispatchThreadID)
{
    uint2 store;
    if (!postFxComputeThread(id, store)) return;
    PFXVertToPix IN = processPostFxCompute(id);
    float2 uv = postFxComputeUv(id);
    float4 behind = tex2D(colorSampler, IN.uv0), plain = behind;
    float wetness = dropState.x;
    float inside = dropState.w;
    float glass = 1.0, doused = 0.0;
    float depth = decodeGBuffer(TEX_SAMPLER(depthSampler), TEX_SAMPLER(prepassSampler), IN.uv2, projParams).w;
    float3 ray = IN.wsEyeRay * depth;
    float grey = skyState.x;
    bool changed = grey > 0.0 || heaven.y > 0.002;
    if (changed) behind.rgb = graded(behind.rgb, normalize(IN.wsEyeRay), length(ray), depth > 0.9999);
    if (changed && skyState.w > 0.01) behind.rgb += lampLight(normalize(IN.wsEyeRay), depth > 0.9999 ? 9999.0 : length(ray), dice(float2(id.xy)).x) * skyState.w;
    float2 p = float2(uv.x * cabinSize.w, uv.y);
    if (inside > 0.5)
    {
        // Where this point is, seen from the driver's head. Seats, dashboard and doors stay dry.
        float3 at = float3(dot(ray, carRight.xyz), dot(ray, carAhead.xyz), dot(ray, carUp.xyz));
        bool cabin = at.x > -cabinSize.x && at.x < cabinSize.y && at.y < cabinSize.z && at.y > -2.6;
        glass = depth > 0.9999 ? 1.0 : (cabin ? 0.0 : 1.0);
        float3 look = normalize(float3(dot(IN.wsEyeRay, carRight.xyz), dot(IN.wsEyeRay, carAhead.xyz), dot(IN.wsEyeRay, carUp.xyz)));
        // Fixed to the car, so the drops stay on the window when the head turns.
        p = float2(atan2(look.x, look.y), -asin(clamp(look.z, -1.0, 1.0))) * 0.85;
        // Only the windscreen gets the splash from the car in front.
        doused = dousing.x * smoothstep(0.35, 0.6, look.y);
        if (look.y > 0.2 && wipeA.x < 900.0)
        {
            float left = wiped(look.xz / look.y * 0.72, (cabinSize.y - cabinSize.x) * 0.5);
            wetness *= left;
            doused *= left;
        }
    }
    if (rainLook.x > 0.001 && glass > 0.0)
    {
        // Falling water shows a smeared bit of the bright sky.
        float3 sky = max(skyLight() * 0.95, behind.rgb);
        float2 fall = falling(normalize(IN.wsEyeRay), depth > 0.9999 ? 9999.0 : length(ray));
        behind.rgb = lerp(behind.rgb, sky, saturate(fall.x * 0.42)) + float3(1.0, 0.95, 0.86) * fall.y * lampAt.w;
    }
    if (max(wetness, doused) <= 0.001 || glass <= 0.0) { pfxOut[store] = float4(sound(behind.rgb, plain.rgb), 1.0); return; }

    float3 drop = 0;
    float3 d;
    if (inside > 0.5)
    {
        d = beads(p * 74.0, dropState.y, 0.85 * wetness);              drop = d.z > drop.z ? d : drop;
        d = beads(p * 41.0 + 31.0, dropState.y, 0.6 * wetness);        drop = d.z > drop.z ? d : drop;
        d = beads(p * 22.0 + 77.0, dropState.y, 0.25 * wetness);       drop = d.z > drop.z ? d : drop;
        d = runners(p * float2(13.0, 3.2), dropState.z, 0.5 * wetness); drop = d.z > drop.z ? d : drop;
    }
    else
    {
        d = beads(p * 46.0, dropState.y * 1.5, 0.022 * wetness);        drop = d.z > drop.z ? d : drop;
        d = beads(p * 25.0 + 13.0, dropState.y * 1.2, 0.01 * wetness);  drop = d.z > drop.z ? d : drop;
    }
    float3 flood = doused > 0.01 ? waterFilm(p, doused, dousing.y) : 0;
    drop.xy = lerp(drop.xy, flood.xy, flood.z);
    drop.z = max(drop.z, flood.z);
    if (drop.z <= 0.0) { pfxOut[store] = float4(sound(behind.rgb, plain.rgb), 1.0); return; }
    // A drop is a tiny lens: it shows the view upside down, darker at its rim and lit from the sky below.
    float2 bend = drop.xy * (inside > 0.5 ? 0.05 + 0.035 * flood.z * doused : 0.04);
    float2 to = clamp(uv - bend * float2(1.0 / cabinSize.w, 1.0), 0.002, 0.998);
    float4 through = tex2Dlod(colorSampler, float4(viewportCoordToRenderTarget(to, rtParams0), 0, 0));
    float back = decodeGBuffer(TEX_SAMPLER(depthSampler), TEX_SAMPLER(prepassSampler), viewportCoordToRenderTarget(to, rtParams2), projParams).w;
    float3 there = (eyeRayTopLeft + eyeRayRight * to.x + eyeRayDown * to.y) * back;
    // The roof and the dashboard are on this side of the glass: a drop does not show them.
    if (inside > 0.5 && back < 0.9999 && dot(there, carAhead.xyz) < cabinSize.z) through.rgb = behind.rgb;
    else if (changed) through.rgb = graded(through.rgb, normalize(there), length(there), back > 0.9999);
    through.rgb *= 0.92 + 0.22 * drop.y - 0.22 * dot(drop.xy, drop.xy);
    // Fresh from the road it is full of air, which makes it milky.
    through.rgb = lerp(through.rgb, skyLight() * 0.6, flood.z * doused * 0.3);
    // On the outside camera a drop is only a hint: strong ones look like bubbles in the sky.
    float seen = drop.z * saturate(max(wetness, doused) * 3.0) * (inside > 0.5 ? 1.0 : 0.5);
    pfxOut[store] = float4(sound(lerp(behind, through, seen).rgb, plain.rgb), 1.0);
}
