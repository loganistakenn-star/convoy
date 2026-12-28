// Convoy: everything outside gets wet. Works from the finished picture, its depth and the way each surface faces: water
// darkens what it soaks, gathers in the dips of flat ground, mirrors the street and stands in beads on the cars.
#define PFX_COMPUTE 1
#include "shaders/common/postFx/postFx.h.hlsl"

uniform_sampler2D(colorSampler, 0);
uniform_sampler2D(prepassSampler, 1);
uniform_sampler2D(depthSampler, 2);
uniform_sampler2D(mapSampler, 3);   // the ground around the camera, see weather.lua
uniform_sampler2D(waterSampler, 4); // how the water moves, see water.cs.hlsl

#define CAR(n) uniform float4 car##n##x; uniform float4 car##n##y; uniform float4 car##n##z;

cbuffer perDraw : register(b0)
{
    uniform float3 eyePosWorld;
    uniform float4 ambientSH9[9];
    uniform float4 heaven;      // see sky.h.hlsl
    uniform float4 wetState;    // how wet, how flooded, how hard it rains, seconds
    uniform float4 mapState;    // the first cell of the map, the height it counts from, and 1 once there is one
    uniform float4 seat;        // sitting in the car: which way it points, and 1
    uniform float churned;      // 1 while cars have stirred the water
    CAR(0) CAR(1) CAR(2) CAR(3) CAR(4) CAR(5)
    POSTFX_UNIFORMS
};

#include "shaders/common/postFx/postFxCompute.h.hlsl"
#include "shaders/convoy/sky.h.hlsl"

float depthAt(float2 uv) { return decodeGBuffer(TEX_SAMPLER(depthSampler), TEX_SAMPLER(prepassSampler), viewportCoordToRenderTarget(uv, rtParams2), projParams).w; }
float3 colorAt(float2 uv) { return tex2Dlod(colorSampler, float4(viewportCoordToRenderTarget(uv, rtParams0), 0, 0)).rgb; }
float3 rayAt(float2 uv) { return eyeRayTopLeft + eyeRayRight * uv.x + eyeRayDown * uv.y; }
// Where a point, seen from the camera, lands on the screen. z: its depth.
float3 screenOf(float3 p)
{
    float3 mid = rayAt(0.5);
    float k = dot(p, mid) / dot(mid, mid);
    float3 q = p / max(k, 1e-6) - eyeRayTopLeft;
    return float3(dot(q, eyeRayRight) / dot(eyeRayRight, eyeRayRight), dot(q, eyeRayDown) / dot(eyeRayDown, eyeRayDown), k);
}

// The map: 96 by 96 cells of 4 metres. Red and green: height of the road there, blue: open sky, alpha: how level.
static const float CELLS = 96.0, CELL = 4.0;
float4 cellAt(float2 c) { return round(tex2Dlod(mapSampler, float4((c + 0.5) / CELLS, 0, 0)) * 255.0); }
// x: height of the road, y: how sure, z: open sky, w: how level
float4 ground(float3 at)
{
    float2 p = at.xy / CELL - mapState.xy - 0.5;
    if (mapState.w < 0.5 || any(p < 0.0) || any(p > CELLS - 2.0)) return float4(0, 0, 1, 1);
    float base = mapState.z;
    float2 i = floor(p), f = frac(p);
    float4 sum = 0;
    float sky = 0.0;
    for (int k = 0; k < 4; k++)
    {
        float2 o = float2(k & 1, k >> 1);
        float4 c = cellAt(i + o);
        float share = (o.x > 0.5 ? f.x : 1.0 - f.x) * (o.y > 0.5 ? f.y : 1.0 - f.y);
        sky += share * c.b / 255.0;
        float high = base + (c.r + c.g * 256.0 - 1.0) * 0.01;
        if (c.r + c.g > 0.5 && abs(high - at.z) < 2.5) sum += share * float4(high, 1.0, 0.0, c.a / 255.0);
    }
    return float4(sum.x / max(sum.y, 1e-4), sum.y, smoothstep(0.25, 0.75, sky), sum.w / max(sum.y, 1e-4));
}

// Rings that spread where drops land.
float2 rings(float2 p, float seconds, float share)
{
    float2 cell = floor(p), sum = 0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    {
        float2 c = cell + float2(x, y);
        float phase = seconds * 1.5 + dice(c + 3.3).x;
        float4 r = dice(c + floor(phase) * 19.0);
        if (r.w > share) continue;
        float2 d = p - c - r.xy;
        float far = length(d), age = frac(phase), edge = far - age * 0.9;
        sum += d / max(far, 0.01) * cos(edge * 46.0) * exp(-edge * edge * (edge > 0.0 ? 420.0 : 70.0)) * (1.0 - age) * (1.0 - age);
    }
    return sum;
}

// Where drops burst on the ground: for a moment a small bright crown stands there. It leans away from the camera, as a
// thing that stands up does.
float bursts(float2 p, float2 look, float seconds, float share)
{
    float sum = 0.0;
    for (int k = 0; k < 2; k++)
    {
        float2 q = p * (k == 0 ? 3.4 : 5.7) + k * 23.0, cell = floor(q);
        float phase = seconds * 2.6 + dice(cell + 1.7).x;
        float4 r = dice(cell + floor(phase) * 31.0);
        float age = frac(phase) * 3.5;
        if (r.w > share || age > 1.0) continue;
        float2 d = q - cell - 0.3 - r.xy * 0.4;
        float along = dot(d, look), side = d.x * look.y - d.y * look.x;
        float tall = 0.22 * sin(age * 3.0) * (0.6 + r.z), wide = 0.03 + 0.09 * age;
        float body = smoothstep(0.0, 0.02, along) * smoothstep(tall, tall * 0.4, along);
        float rim = exp(-pow((abs(side) - wide * (0.5 + along / max(tall, 0.01) * 0.6)) / 0.022, 2.0));
        sum += body * rim * (1.0 - age * 0.6);
    }
    return sum;
}

// What cars did to the water. xy: how it leans, z: foam, w: swept away by tyres.
static const float WIDE = 96.0, GRID = 0.125;
float4 waterAt(float2 w) { return tex2Dlod(waterSampler, float4(w / WIDE, 0, 0)); }
float covered(float2 w) { float2 d = abs(w - eyePosWorld.xy); return saturate((46.0 - max(d.x, d.y)) / 8.0); }
float4 stirred(float2 w)
{
    float k = churned < 0.5 ? 0.0 : covered(w);
    if (k <= 0.0) return 0;
    float4 e = waterAt(w + float2(GRID, 0)), o = waterAt(w - float2(GRID, 0)), n = waterAt(w + float2(0, GRID)), s = waterAt(w - float2(0, GRID));
    // Below zero in w only marks a kerb.
    return float4((float2(o.x - e.x, s.x - n.x)) / (2.0 * GRID), (max(e.zw, 0.0) + max(o.zw, 0.0) + max(n.zw, 0.0) + max(s.zw, 0.0)) * 0.25) * k;
}
// Gusts: patches of fine ripples that wander over the water with the wind, and calm water in between.
static const float2 WIND = float2(0.83, 0.56);
float gust(float2 w, float seconds)
{
    float2 p = float2(dot(w, WIND) - seconds * 1.7, dot(w, float2(-WIND.y, WIND.x)) * 0.55);
    return smoothstep(0.42, 0.72, noise(p * 0.17) * 0.65 + noise(p * 0.6 + 11.0) * 0.35);
}
float2 dents(float2 w, float away, float churn, float blow)
{
    float seconds = wetState.w, rain = wetState.z;
    float2 lean = 0;
    if (away < 32.0 && rain > 0.01)
    {
        lean = rings(w * 3.1, seconds, rain * 0.8);
        if (away < 18.0) lean += rings(w * 5.3 + 40.0, seconds * 1.2, rain * 0.7) * 0.8 * saturate((18.0 - away) / 5.0);
        lean *= 0.11 * saturate(1.3 - away / 25.0);
        // In a downpour the rings run into each other and the whole face of the water trembles.
        if (away < 9.0 && rain > 0.4) lean += rings(w * 9.0 + 80.0, seconds * 1.6, rain * 0.8) * 0.06 * saturate(1.6 - away / 5.6) * (rain - 0.4) * 1.6;
    }
    float near = saturate(1.5 - away / 40.0);
    // Wind ripples stand across the wind and are much longer than they are wide.
    float2 q = float2(dot(w, WIND), dot(w, float2(-WIND.y, WIND.x)) * 0.4);
    float small = noise(q * 13.0 - float2(seconds * 5.5, 0.0)) + noise(q * 21.0 - float2(seconds * 7.5, 9.0)) * 0.6 - 0.8;
    float cross = noise(q * 11.0 - float2(seconds * 5.0, 40.0)) - 0.5;
    lean += (WIND * small + float2(-WIND.y, WIND.x) * cross * 0.5) * (0.006 + 0.05 * blow) * near;
    lean += (float2(noise(w * 1.3 + seconds * 0.5), noise(w * 1.3 + 50.0 - seconds * 0.4)) - 0.5) * 0.016;
    lean += (float2(noise(w * 8.0 + seconds * 3.0), noise(w * 8.0 + 90.0 - seconds * 3.0)) - 0.5) * 0.35 * saturate(churn);
    return lean;
}
// How far the ripples too small to draw smear what the water mirrors.
float ruffle(float away, float blow) { return (0.003 + 0.017 * wetState.z * wetState.z + 0.02 * blow) * saturate(0.25 + away / 30.0); }

// Bubbles that heavy rain leaves on standing water. They drift with the wind and burst. x: the skin, y: the glint.
float2 bubbles(float2 w, float seconds, float share)
{
    float2 sum = 0;
    for (int k = 0; k < 2; k++)
    {
        float2 p = (w - WIND * seconds * 0.05) * (k == 0 ? 5.0 : 9.0) + k * 31.0, cell = floor(p);
        float4 a = dice(cell + 5.1);
        float phase = seconds * (0.25 + 0.3 * a.y) + a.x;
        float4 b = dice(cell + floor(phase) * 13.0);
        if (b.w > share) continue;
        float size = (0.018 + 0.034 * b.z * b.z * b.z) * smoothstep(0.0, 0.04, frac(phase)) * step(frac(phase), 0.55 + 0.4 * b.x);
        float2 d = p - cell - 0.2 - b.xy * 0.6;
        float far = length(d) / max(size, 1e-3);
        if (far > 1.2) continue;
        sum += float2(smoothstep(0.6, 0.95, far) * smoothstep(1.2, 1.0, far) + 0.1 * step(far, 1.0), smoothstep(0.3, 0.1, length(d / max(size, 1e-3) - float2(0.35, 0.45))));
    }
    return sum;
}

// Foam breaks up into lace as it thins out. It lies on the water, so its pattern stays where it is.
float foam(float2 w, float much)
{
    if (much < 0.03) return 0.0;
    float2 bent = w + (float2(noise(w * 1.9), noise(w * 1.9 + 31.0)) - 0.5) * 0.7 + (float2(noise(w * 9.0), noise(w * 9.0 + 13.0)) - 0.5) * 0.12;
    float a = 1.0 - abs(noise(bent * 4.3) * 2.0 - 1.0), b = 1.0 - abs(noise(bent * 11.0 + 7.0) * 2.0 - 1.0), c = noise(w * 31.0), d = noise(w * 74.0);
    float lace = a * 0.3 + b * 0.28 + c * 0.22 + d * 0.2;
    // Thick foam is a closed blanket, thin foam a few soft threads and bubbles.
    return smoothstep(0.92 - much * 0.75, 1.12 - much * 0.72, lace) * saturate(much * 2.0);
}

float3 inCar(float4 x, float4 y, float4 z, float3 p) { return float3(dot(x.xyz, p) + x.w, dot(y.xyz, p) + y.w, dot(z.xyz, p) + z.w); }
bool within(float3 p)
{
#define IN(k) all(abs(inCar(car##k##x, car##k##y, car##k##z, p)) < float3(0.96, 0.96, 0.85))
    return IN(0) || IN(1) || IN(2) || IN(3) || IN(4) || IN(5);
}

// What lies beyond the rim of the picture nobody knows. It gets the plain, soft tone of what stands along that rim: any
// shape put there would show up as a slanted patch on the road.
float3 rimTone(float2 p, float3 sky) { p = saturate(p); return min(depthAt(p) > 0.9999 ? sky : colorAt(p), sky * 1.5); }
float3 beyond(float2 uv, float3 sky)
{
    float x = clamp(uv.x, 0.0, 1.0);
    float3 left = 0, right = 0, top = 0;
    // One tone for the whole left side, one for the right, and one above that changes slowly from left to right.
    float side = saturate((uv.y - min(uv.x, 1.0 - uv.x)) / 0.5 + 0.5), over = smoothstep(0.25, 0.75, x);
    side = side * side * (3.0 - 2.0 * side);
    for (int i = 0; i < 4; i++)
    {
        float2 p = float2(0.02 + 0.03 * (i & 1), 0.05 + 0.11 * i);
        if (side > 0.0 && over < 1.0) left += rimTone(p, sky);
        if (side > 0.0 && over > 0.0) right += rimTone(float2(1.0 - p.x, p.y), sky);
        if (side < 1.0) top += rimTone(float2(x + (i - 1.5) * 0.14, 0.02 + 0.05 * (i & 1)), sky);
    }
    return lerp(top, lerp(left, right, over), side) * 0.25;
}
// A rough mirror draws everything out, up and down far more than sideways, and more the further away it is.
float3 smear(float2 uv, float3 sharp, float3 sky, float2 wide, float jitter)
{
    if (wide.y < 0.0025) return sharp;
    float3 sum = sharp;
    float all_ = 1.0;
    for (int i = 0; i < 5; i++)
    {
        float t = (i + jitter) / 2.5 - 1.0, side = frac(i * 0.618 + jitter * 3.7) * 2.0 - 1.0;
        float2 p = clamp(uv + float2(side * wide.x, t * wide.y), 0.002, 0.998);
        float share = 1.0 - 0.75 * t * t;
        sum += min(depthAt(p) > 0.9999 ? sky : colorAt(p), 40.0) * share;
        all_ += share;
    }
    return sum / all_;
}
// What a mirror at this point shows.
float3 mirror(float3 from, float3 way, float rough, float jitter, float grain)
{
    float3 sky = overcast(way, wetState.w);
    float flat = max(-normalize(from).z, 0.06), long_ = length(from);
    float reach = (0.1 + long_ * 0.01) * (0.6 + 0.8 * jitter), travelled = reach, before = 0.0;
    float3 s = 0;
    for (int i = 0; i < 26; i++)
    {
        s = screenOf(from + way * travelled);
        if (s.z <= 0.0 || s.y > 1.0) break;
        if (any(s.xy < 0.0) || s.x > 1.0) return beyond(s.xy, sky);
        float there = depthAt(s.xy);
        // As thick as the last step was long, so nothing is stepped over.
        float thick = 0.3 + (travelled - before) * 1.3;
        if (s.z > there && s.z - there < thick && there < 0.9999)
        {
            float lo = before, hi = travelled;
            for (int k = 0; k < 5; k++)
            {
                float at = (lo + hi) * 0.5;
                s = screenOf(from + way * at);
                if (s.z > depthAt(s.xy)) hi = at; else lo = at;
            }
            // Went behind something that only stands in front: no picture of what is there.
            s = screenOf(from + way * hi);
            float2 uv = s.xy;
            float hit = depthAt(uv);
            if (hit > 0.9999 || abs(s.z - hit) > 0.25 + hi * 0.05) { before = travelled; travelled += reach; reach *= 1.24; continue; }
            // Along the edge of thin things the picture holds a bit of the clear sky the game still has up there.
            float2 px = 1.5 / dispatchRect.zw;
            float3 c = colorAt(uv);
            if (max(max(depthAt(uv + float2(px.x, 0)), depthAt(uv - float2(px.x, 0))), max(depthAt(uv + float2(0, px.y)), depthAt(uv - float2(0, px.y)))) > 0.9999)
                c = min(dot(c, float3(0.2126, 0.7152, 0.0722)), sky * 0.6);
            float draw = rough * 2.2 * hi / (hi + long_);
            c = smear(s.xy, c, sky, float2(draw * flat, draw), grain);
            // Long before the rim the picture starts to give way, so no line shows where it ends.
            float2 rim = smoothstep(0.0, float2(0.16, 0.14), float2(min(s.x, 1.0 - s.x), s.y));
            float sure = rim.x * rim.y;
            return sure > 0.995 ? c : lerp(beyond(s.xy, sky), c, sure);
        }
        // Into the underside of a car, which the camera never sees: dark.
        if (s.z > there && s.z - there < 6.0 && within(from + way * travelled)) return colorAt(s.xy) * 0.22;
        before = travelled;
        travelled += reach;
        reach *= 1.24;
    }
    // Open sky. What stands beside it still runs into it.
    s = screenOf(from + way * 400.0);
    if (rough < 0.004 || s.z <= 0.0 || s.y > 1.0 || any(s.xy < 0.0) || s.x > 1.0) return sky;
    return smear(s.xy, sky, sky, float2(rough * 2.2 * flat, rough * 2.2), grain);
}

// The bottom, seen through leaning water, is shifted. As a factor for what is already there.
float3 bend(float2 uv, float3 bottom, float2 lean, float deep, float3 plain)
{
    float3 s = screenOf(bottom - float3(lean * deep * 0.6, 0.0));
    if (any(s.xy < 0.0) || any(s.xy > 1.0) || abs(depthAt(s.xy) - screenOf(bottom).z) > 0.6) return 1.0;
    return clamp((colorAt(s.xy) + 0.002) / (plain + 0.002), 0.3, 3.0);
}

PFX_NUMTHREADS
void main(uint3 id : SV_DispatchThreadID)
{
    uint2 store;
    if (!postFxComputeThread(id, store)) return;
    float2 uv = postFxComputeUv(id);
    float4 behind = float4(colorAt(uv), 1.0);
    float4 g = decodeGBuffer(TEX_SAMPLER(depthSampler), TEX_SAMPLER(prepassSampler), viewportCoordToRenderTarget(uv, rtParams2), projParams);
    if (g.w > 0.9999 || wetState.x <= 0.001) { pfxOut[store] = behind; return; }

    float3 view = rayAt(uv) * g.w, dir = normalize(view);
    float away = length(view);
    float3 at = eyePosWorld + view, n = normalize(g.xyz);
    float4 road = ground(at);
    float open = road.z;

    // Inside the box around a car, and where, in metres.
    float3 local = 9.0, spot = 0, l;
#define LOOK(k) l = inCar(car##k##x, car##k##y, car##k##z, view); if (all(abs(l) < 1.0)) { local = l; spot = l / float3(length(car##k##x.xyz), length(car##k##y.xyz), length(car##k##z.xyz)); }
    LOOK(0) LOOK(1) LOOK(2) LOOK(3) LOOK(4) LOOK(5)
    bool car = local.x < 2.0;

    float wet = wetState.x * open, flood = wetState.y * open;
    if (wet <= 0.001) { pfxOut[store] = behind; return; }
    // It does not rain in the cabin.
    if (seat.w > 0.5 && all(abs(inCar(car0x, car0y, car0z, view)) < 1.0) && dot(view, seat.xyz) < 1.3) { pfxOut[store] = behind; return; }
    float3 color = behind.rgb;
    float jitter = frac(52.9829189 * frac(dot(float2(store), float2(0.06711056, 0.00583715))));

    float top = road.x + flood * (0.05 + 0.23 * road.w) - (1.0 - flood) * 0.03 - saturate(1.0 - road.y * 1.7) * 0.5;
    float under = top - at.z;
    // Deep under water none of what a puddle does can be seen.
    bool sunk = !car && flood > 0.01 && road.y > 0.2 && under > 0.08 && dir.z < -0.005 && under / max(-dir.z, 0.02) < away - 0.15;
    float3 from = view, mean = n, base = color;
    float much = 0.0, rough = 0.0;
    float4 wake = stirred(at.xy);
    if (car)
    {
        // Only what the rain reaches: roof, bonnet, and a little on the sides.
        float up = smoothstep(-0.1, 0.8, n.z) * wet;
        base *= lerp(1.0, 0.93, up);
        // Beads on the paint. They catch the sky on one side and are dark on the other.
        if (away < 14.0 && up > 0.0)
        {
            float2 p = (n.z > 0.6 ? spot.xy : float2(abs(local.x) > 0.75 ? spot.y : spot.x, spot.z)) * 62.0;
            float4 r = dice(floor(p));
            float2 d = frac(p) - 0.5 - (r.xy - 0.5) * 0.4;
            float size = lerp(0.12, 0.42, r.z * r.z), far = length(d) / size;
            if (far < 1.0 && r.w < 0.75 * wet)
                base = lerp(base, base * (0.75 + 0.9 * far * far) + skyLight() * 0.16 * smoothstep(0.5, 0.0, length(d / size - float2(0.25, 0.3))), up * (1.0 - smoothstep(0.8, 1.0, far)) * saturate((14.0 - away) / 8.0));
        }
    }
    else
    {
        // The real slope of the ground, without the bumps painted on it.
        float2 px = 1.0 / dispatchRect.zw;
        float3 a1 = rayAt(uv + float2(px.x, 0)) * depthAt(uv + float2(px.x, 0)) - view, a2 = view - rayAt(uv - float2(px.x, 0)) * depthAt(uv - float2(px.x, 0));
        float3 b1 = rayAt(uv + float2(0, px.y)) * depthAt(uv + float2(0, px.y)) - view, b2 = view - rayAt(uv - float2(0, px.y)) * depthAt(uv - float2(0, px.y));
        float3 face = normalize(cross(dot(a1, a1) < dot(a2, a2) ? a1 : a2, dot(b1, b1) < dot(b2, b2) ? b1 : b2));
        if (dot(face, dir) > 0.0) face = -face;
        if (away > 60.0) face = lerp(face, n, saturate((away - 60.0) / 40.0));

        float up = smoothstep(0.35, 0.9, face.z);
        // Water soaks in and darkens. Walls only get streaks.
        float streak = noise(float2(dot(at.xy, float2(0.8, 0.6)) * 2.3, at.z * 0.25)) * 0.6 + noise(at.xy * 0.7) * 0.4;
        base *= lerp(1.0, lerp(0.56, 1.0, wake.w), wet * lerp(0.35 * smoothstep(0.25, 0.8, streak), 1.0, up));
        // Where a tyre has just been only a thin, pale film is left.
        base += skyLight() * 0.035 * wake.w * wet * up;

        float level = smoothstep(0.972, 0.996, face.z);
        float2 w = at.xy;
        float dip = noise(w * 0.19) * 0.46 + noise(w * 0.53 + 17.0) * 0.3 + noise(w * 1.7 + 5.0) * 0.15 + noise(w * 5.3) * 0.06;
        dip += (dice(floor(w * 90.0)).x - 0.5) * 0.02 * saturate(1.0 - away / 12.0);
        // Tyres push the water out of a puddle for a moment.
        float need = lerp(lerp(0.95, 0.575, smoothstep(0.25, 1.0, wet)), 0.42, flood) + 0.2 * wake.w;
        float pool = sunk ? 0.0 : level * smoothstep(need - 0.012, need + 0.05, dip);
        float damp = level * smoothstep(need - 0.16, need, dip);

        float3 film = normalize(lerp(face, n, 0.7) + face * 0.45);
        float blow = pool > 0.0 ? gust(w, wetState.w) : 0.0;
        float2 lean = pool > 0.0 ? dents(w, away, wake.z, blow) + wake.xy * 0.6 : 0.0;
        float3 still = normalize(face + float3(lean, 0.0));
        float2 look = dir.xy / max(length(dir.xy), 0.05);
        if (pool > 0.0 && away < 25.0) base *= lerp(1.0, bend(uv, view, lean, 0.12, behind.rgb) * (1.0 + dot(lean, look) * 0.9), pool);
        mean = normalize(lerp(film, still, pool));
        much = up * lerp(lerp(0.52, 0.8, damp) * wet * (1.0 - 0.5 * wake.w), 1.0, pool) * smoothstep(260.0, 120.0, away);
        base *= lerp(1.0, 0.62, pool);
        base = lerp(base, skyLight() * 0.55, foam(w, wake.z * 0.8) * pool);
        // The stones of the road stick out of a thin film, so only a puddle is a clean mirror.
        rough = lerp(lerp(0.085, 0.05, damp), ruffle(away, blow) * 0.7, pool);
        if (pool > 0.5 && away < 6.5 && wetState.z > 0.3)
        {
            float2 b = bubbles(w, wetState.w, (wetState.z - 0.3) * 0.7) * saturate((6.5 - away) / 3.0);
            base = lerp(base, skyLight() * 0.6, saturate(b.x * 0.2 + b.y * 0.45));
        }
        from = view + face * (0.01 + away * 0.0015);
    }

    // The street under water: a level surface at the height of the road, so a kerb is a shore and tyres stand in it.
    if (flood > 0.01 && road.y > 0.2 && under > 0.0 && dir.z < -0.005)
    {
        float through = under / max(-dir.z, 0.02);
        if (through < away - 0.15)
        {
            // Waves really stand up: they climb the kerb, and a groove shows the road.
            float3 surface = view - dir * through;
            if (churned > 0.5)
            {
                float lift = waterAt(eyePosWorld.xy + surface.xy).x * covered(eyePosWorld.xy + surface.xy);
                under = max(under + lift, 0.0);
                through = under / max(-dir.z, 0.02);
                surface = view - dir * through;
            }
            float shore = smoothstep(0.0, 0.035, under);
            float2 w = eyePosWorld.xy + surface.xy;
            wake = stirred(w);
            // Mud hangs in it in clouds.
            float3 murk = skyLight() * float3(0.17, 0.158, 0.13) * (0.72 + 0.56 * noise(w * 0.35 + wetState.w * 0.03));
            float blow = gust(w, wetState.w);
            float2 lean = dents(w, length(surface), wake.z, blow) + wake.xy;
            float2 look = dir.xy / max(length(dir.xy), 0.05);
            float3 bed = base * 0.8;
            if (away < 25.0) bed *= bend(uv, view, lean, 0.1 + under * 1.6, behind.rgb);
            float3 deep = lerp(murk, bed, exp(-through * 2.2)) * (1.0 + clamp(dot(lean, look) * 1.1, -0.35, 0.5));
            // Churned water is full of air and turns pale.
            float froth = foam(w, wake.z);
            deep = lerp(deep, skyLight() * 0.7, froth * 0.85 + saturate(wake.z) * 0.08);
            if (wetState.z > 0.3 && length(surface) < 6.5)
            {
                float2 b = bubbles(w, wetState.w, (wetState.z - 0.3) * 0.7) * saturate((6.5 - length(surface)) / 3.0);
                deep = lerp(deep, skyLight() * 0.6, saturate(b.x * 0.2 + b.y * 0.45));
            }
            base = lerp(base, deep, shore);
            rough = lerp(rough, ruffle(length(surface), blow) + saturate(wake.z) * 0.03, shore);
            mean = normalize(lerp(mean, normalize(float3(lean, 1.0)), shore));
            much = lerp(much, 1.0 - froth * 0.88, shore);
            from = lerp(from, surface, shore);
        }
    }

    color = base;
    float shine = 0.02 + 0.98 * pow(1.0 - saturate(dot(-dir, mean)), 5.0);
    // Too faint to tell from the plain sky: no search for what is mirrored.
    if (much * shine > 0.004 && much * shine < 0.022) color = lerp(color, overcast(reflect(dir, mean), wetState.w), shine * much * 0.8);
    else if (much * shine > 0.004)
    {
        float3 way = reflect(dir, mean);
        way.z = max(way.z, 0.015);
        color = lerp(color, mirror(from, way, rough, 0.4 + 0.6 * jitter, jitter), saturate(shine * much));
    }
    // Close to the camera the game's own splashes do this better.
    if (away > 4.0 && away < 45.0 && wetState.z > 0.02 && (n.z > 0.75 || much > 0.9) && dir.z < -0.02)
    {
        float2 w = eyePosWorld.xy + (car ? view.xy : from.xy);
        float flat = max(length(dir.xy), 0.05);
        float2 look = dir.xy / flat;
        float burst = bursts(w, look, wetState.w, saturate(wetState.z * 0.9 + 0.1) * 0.8);
        color += skyLight() * 0.4 * burst * open * smoothstep(4.0, 7.0, away) * saturate((45.0 - away) / 25.0);
    }
    pfxOut[store] = float4(sound(color, behind.rgb), 1.0);
}
