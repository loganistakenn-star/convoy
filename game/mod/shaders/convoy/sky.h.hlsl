// Convoy: the closed grey sky of a rainy day. The picture, the haze and every reflection use this same one, as bright as
// the light the game itself says falls from above. Needs ambientSH9 and heaven in the constants of whoever includes it.
// heaven: how gloomy it is, how much mist lies on the ground, how high the camera stands above it, seconds.
float4 dice(float2 p)
{
    float4 q = frac(p.xyxy * float4(0.1031, 0.1030, 0.0973, 0.1099));
    q += dot(q, q.wzxy + 33.33);
    return frac((q.xxyz + q.yzzw) * q.zywx);
}
float noise(float2 p)
{
    float2 i = floor(p), f = frac(p);
    f = f * f * (3.0 - 2.0 * f);
    return lerp(lerp(dice(i).x, dice(i + float2(1, 0)).x, f.x), lerp(dice(i + float2(0, 1)).x, dice(i + 1.0).x, f.x), f.y);
}
// One broken number would blacken the picture for good, as each frame is built on the last one.
float3 sound(float3 c, float3 otherwise) { return all(c >= 0.0) && all(c < 60000.0) ? c : otherwise; }
float3 skyLight()
{
    float3 c = sound(ambientSH9[0].rgb * 0.282095, 0.0);
    // Nearly without colour, but not quite: a trace of the time of day stays.
    return lerp(dot(c, float3(0.2126, 0.7152, 0.0722)) * float3(1.0, 1.0, 1.005), c, 0.18);
}
float3 overcast(float3 way, float seconds)
{
    float up = max(way.z, 0.0);
    float2 p = way.xy / (up + 0.16) * 1.1 + 37.0 + seconds * float2(0.012, 0.006);
    float cloud = noise(p) * 0.5 + noise(p * 2.1 + 9.0) * 0.27 + noise(p * 4.3 + 3.0) * 0.15 + noise(p * 9.1) * 0.08;
    // Before a storm the clouds bulge, black below and torn where light still gets through, with a pale strip at the horizon.
    float gloom = heaven.x;
    if (gloom > 0.01) cloud = lerp(cloud, saturate(cloud * 0.55 + noise(p * 0.55 + 71.0) * 0.6 - 0.08), gloom * 0.8);
    float shade = lerp(1.0, lerp(0.62 + 0.7 * cloud, 0.3 + 1.35 * cloud * cloud, gloom), smoothstep(0.02, lerp(0.4, 0.22, gloom), up));
    return skyLight() * shade * lerp(1.02, 0.86, smoothstep(0.0, 0.6, up)) * lerp(1.0, lerp(0.95, 0.7, smoothstep(0.0, 0.3, up)), gloom) * lerp(1.0, float3(0.92, 0.99, 1.07), gloom);
}
