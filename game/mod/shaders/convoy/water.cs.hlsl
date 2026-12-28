// Convoy: water that moves. A square of the world around the camera, 768 by 768 cells of 12.5 cm, holds how high the water
// stands above its rest (r), how fast it rises (g), how much foam floats on it (b) and where tyres swept it away (a).
// Below zero in a means a kerb or a wall stands there, and waves come back from it.
// Every frame is worked out from the one before. A cell of the picture always belongs to the same spot of the world,
// wrapping round at the edges, so nothing has to be moved along when the camera travels.
#define PFX_COMPUTE 1
#include "shaders/common/postFx/postFx.h.hlsl"

uniform_sampler2D(beforeSampler, 0);

cbuffer perDraw : register(b0)
{
    uniform float4 pool;     // middle of the square now and in the last frame, in cells
    uniform float4 passing;  // seconds since then, how deep, how hard it rains
    uniform float4 tyre0; uniform float4 tyre1; uniform float4 tyre2; uniform float4 tyre3;        // the way each tyre
    uniform float4 tyre4; uniform float4 tyre5; uniform float4 tyre6; uniform float4 tyre7;        // rolled since then,
    uniform float4 tyre8; uniform float4 tyre9; uniform float4 tyre10; uniform float4 tyre11;      // in metres from the
    uniform float4 tyre12; uniform float4 tyre13; uniform float4 tyre14; uniform float4 tyre15;    // middle
    uniform float4 press0; uniform float4 press1; uniform float4 press2; uniform float4 press3;    // and how hard
    uniform float4 nose0; uniform float4 nose1; uniform float4 nose2; uniform float4 nose3;        // the front of each car
    uniform float4 shove;
    uniform float4 wall0; uniform float4 wall1; uniform float4 wall2; uniform float4 wall3;        // the bits of kerb and
    uniform float4 wall4; uniform float4 wall5; uniform float4 wall6; uniform float4 wall7;        // wall found just now
    POSTFX_UNIFORMS
};
#include "shaders/common/postFx/postFxCompute.h.hlsl"

static const float SIDE = 768.0, CELL = 0.125;
float4 before(float2 cell) { return tex2Dlod(beforeSampler, float4((cell + 0.5) / SIDE, 0, 0)); }

// Nothing in nature is even: how much more or less than usual happens at this spot.
float uneven(float2 p)
{
    float2 i = floor(p), f = frac(p);
    f = f * f * (3.0 - 2.0 * f);
    float4 r = frac(sin(float4(dot(i, float2(12.99, 78.23)), dot(i + float2(1, 0), float2(12.99, 78.23)), dot(i + float2(0, 1), float2(12.99, 78.23)), dot(i + 1.0, float2(12.99, 78.23)))) * 4375.85);
    return 0.45 + 1.1 * lerp(lerp(r.x, r.y, f.x), lerp(r.z, r.w, f.x), f.y);
}
float beside(float2 p, float4 way)
{
    float2 d = way.zw - way.xy, q = p - way.xy;
    return length(q - d * saturate(dot(q, d) / max(dot(d, d), 1e-6)));
}
// A tyre presses a groove, piles the water up on both sides of it, beats air into it and leaves the road behind it nearly dry.
void roll(float2 p, float4 way, float hard, inout float4 w)
{
    if (hard <= 0.01) return;
    float d = beside(p, way);
    if (d > 1.3) return;
    float own = uneven(fmod(p + pool.xy * CELL, 512.0) * 1.9);
    float groove = exp(-d * d / 0.022), bank = exp(-(d - 0.33) * (d - 0.33) / 0.016);
    float high = (0.014 + 0.075 * passing.y) * hard * own;
    w.r = lerp(w.r, -high * 0.6, exp(-d * d / 0.3) * 0.5 * passing.y);
    w.r = lerp(w.r, -high, groove * 0.9);
    w.r = lerp(w.r, max(w.r, high * 0.8), bank * 0.8);
    w.g *= 1.0 - groove * 0.8;
    w.b = max(w.b, hard * (groove * 0.95 + bank * 0.6));
    // Rolling over a kerb proves it is no wall here.
    float swept = saturate(exp(-d * d / 0.04) * 1.8) * saturate(hard * 3.0);
    if (swept > 0.2) w.a = max(w.a, swept);
}
// The front of a car in deep water pushes a swell ahead of itself.
void push(float2 p, float4 way, float hard, inout float4 w)
{
    if (hard <= 0.01) return;
    float d = beside(p, way), k = exp(-d * d / 0.2);
    w.r = max(w.r, 0.11 * hard * k * uneven(fmod(p + pool.xy * CELL, 512.0) * 1.4));
    w.b = max(w.b, 0.45 * hard * hard * k);
}

bool solid(float4 w) { return w.a < -0.5; }
// What a neighbour adds. A wall answers with the cell's own height, which is what sends a wave back.
float4 beyond(float2 cell, float4 own) { float4 n = before(cell); return solid(n) ? own : n; }
bool built(float2 p, float4 way) { return dot(way, way) > 0.0 && beside(p, way) < 0.13; }

PFX_NUMTHREADS
void main(uint3 id : SV_DispatchThreadID)
{
    uint2 store;
    if (!postFxComputeThread(id, store)) return;
#ifdef KEEP
    pfxOut[store] = before(store);
#else
    // Which spot of the world this cell stands for.
    float2 first = pool.xy - SIDE * 0.5, cell = first + frac((store - first) / SIDE) * SIDE;
    cell = round(cell);
    float2 was = cell - pool.zw + SIDE * 0.5;
    float2 rim = min(cell - first, first + SIDE - 1.0 - cell);
    if (any(was < 1.0) || any(was > SIDE - 2.0) || any(rim < 1.0)) { pfxOut[store] = 0; return; }

    float4 w = before(store);
    bool wall = solid(w);
    // The wall itself shows the height of the water beside it.
    if (wall) w.rgb = float3((before(store + float2(1, 0)).r + before(store - float2(1, 0)).r + before(store + float2(0, 1)).r + before(store - float2(0, 1)).r) * 0.24, 0.0, 0.0);
    float4 near = beyond(store + float2(1, 0), w) + beyond(store - float2(1, 0), w) + beyond(store + float2(0, 1), w) + beyond(store - float2(0, 1), w);
    float4 slant = beyond(store + float2(1, 1), w) + beyond(store - float2(1, 1), w) + beyond(store + float2(1, -1), w) + beyond(store + float2(-1, 1), w);
    float4 bend = (near * 4.0 + slant - w * 20.0) / 6.0;
    float dt = passing.x;
    // Deep water carries waves faster and keeps them longer.
    float run = lerp(0.55, 1.65, passing.y);
    if (wall) bend = 0.0;
    w.g += bend.r * run * run / (CELL * CELL) * dt;
    w.g += bend.g * min(lerp(0.9, 0.16, passing.y) * dt, 0.15);
    w.g *= exp(-dt * lerp(1.6, 0.4, passing.y));
    w.r += w.g * dt;
    w.r *= exp(-dt * 0.15);
    w.b = max(0.0, w.b + bend.b * min(1.1 * dt, 0.15)) * exp(-dt * 0.75);
    if (!wall) w.a = max(0.0, w.a - dt * (passing.z < 0.02 ? 0.006 : lerp(0.08, 0.3, passing.z)) - dt * passing.y * 0.6);

    float2 p = (cell + 0.5 - pool.xy) * CELL;
    push(p, nose0, shove.x, w); push(p, nose1, shove.y, w); push(p, nose2, shove.z, w); push(p, nose3, shove.w, w);
    roll(p, tyre0, press0.x, w); roll(p, tyre1, press0.y, w); roll(p, tyre2, press0.z, w); roll(p, tyre3, press0.w, w);
    roll(p, tyre4, press1.x, w); roll(p, tyre5, press1.y, w); roll(p, tyre6, press1.z, w); roll(p, tyre7, press1.w, w);
    roll(p, tyre8, press2.x, w); roll(p, tyre9, press2.y, w); roll(p, tyre10, press2.z, w); roll(p, tyre11, press2.w, w);
    roll(p, tyre12, press3.x, w); roll(p, tyre13, press3.y, w); roll(p, tyre14, press3.z, w); roll(p, tyre15, press3.w, w);
    if (built(p, wall0) || built(p, wall1) || built(p, wall2) || built(p, wall3) || built(p, wall4) || built(p, wall5) || built(p, wall6) || built(p, wall7)) w = float4(w.r, 0.0, 0.0, -1.0);
    // Never let one broken number spread.
    pfxOut[store] = all(abs(w) < 50.0) ? clamp(w, float4(-0.25, -4.0, 0.0, -1.0), float4(0.25, 4.0, 1.0, 1.0)) : 0;
#endif
}
