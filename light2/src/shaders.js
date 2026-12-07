// Shared lighting code, used per-vertex (Gouraud) or per-fragment.
const LIGHTING = /* glsl */ `
uniform vec3  uCamPos;
uniform vec3  uLightDir;      // directional light: unit vector toward the light (same everywhere)
uniform vec3  uLightColor;
uniform float uLightIntensity;

uniform vec3  uAmbientColor;
uniform float uKa;
uniform vec3  uDiffuseColor;
uniform float uKd;
uniform vec3  uSpecularColor;
uniform float uKs;
uniform float uShininess;
uniform float uRoughness;     // GGX: perceptual roughness, alpha = roughness^2
uniform float uMetalness;     // GGX: 0 dielectric (F0 = 0.04), 1 metal (F0 = base color)
uniform bool  uGgxMasking;    // GGX: include the Smith masking-shadowing term G (else G = 1)
uniform bool  uOrenNayar;     // GGX: Oren-Nayar diffuse instead of Lambert
uniform float uBlinnExpScale; // 1, or 4 to approximate Phong's highlight size
uniform vec3  uTerms;         // enable ambient / diffuse / specular
uniform bool  uTwoSided;
uniform bool  uSpecOcclusion; // only show specular where N.L > 0
uniform int   uModelA;        // model used (left side when split)
uniform int   uModelB;        // right side when split
uniform bool  uSplit;
uniform int   uMode;          // where lighting is evaluated: 0 fragment, 1 vertex (Gouraud), 2 face (flat)
uniform bool  uAmbientTex;     // textured surface: constant ambient is tinted by the base color too
uniform bool  uIrrOn;         // ambient from the sky irradiance cubemap instead of ka * ambient color
uniform float uIrrStrength;
uniform highp samplerCube uIrradiance;   // E(N) / pi, linear

vec3 irradiance(vec3 N) { return texture(uIrradiance, N).rgb; }

// Directional shadow map. uShadowMat maps world -> clip space of the shadow map (with the
// [0,1] bias folded in): orthographic, or perspective-warped (PSM / LiSPSM), so lookups
// always divide by w. Because a warped map's depth is non-linear, every bias and the PCF
// kernel live in world space: the receiver point is moved toward the light / along N, and
// each PCF tap is a world-space offset that is projected on its own. VSM compares linear
// depth along the light (uShadowDepthPlane), which no warp distorts.
// Receivers outside the map are lit: everything that can shadow them is inside it.
// Cascades: the map is a texture array, one layer (and one matrix) per slice of the view
// depth. A point uses the first cascade whose far split lies beyond its view depth.
uniform bool  uShadowMap;
uniform highp sampler2DArrayShadow uShadowTex;   // compare sampler: LEQUAL + linear = 2x2 PCF
uniform mat4  uShadowMats[4];     // per cascade (only [0] without cascades)
uniform int   uCascades;          // 1 = a single map
uniform vec4  uCascadeSplits;     // far view distance of cascades 0..2 (the last reaches to the end)
uniform vec3  uCascadeEye;        // the real camera (also in the mirror pass)
uniform vec3  uCascadeFwd;
uniform bool  uCascadeDebug;      // tint every receiver by its cascade
uniform vec4  uShadowDepthPlane;  // VSM: dot(P, xyz) + w = linear light depth in [0,1]
uniform float uShadowBias;        // world units toward the light
uniform float uShadowNormalBias;  // world units along the surface normal
uniform int   uShadowPcf;         // grid kernels: radius in taps, (2r+1)^2 lookups
uniform float uShadowSoftness;    // kernel width at the receiver, world units
// PCF sampling: 0 regular grid (box), 1 Gaussian-weighted grid, 2 Poisson disk,
// 3 Poisson disk rotated by a random angle per pixel (per vertex in per-vertex mode),
// 4 "4x4/4": 4 taps of a 4x4 grid, picked by a 2x2 pixel dither (GPU Gems ch. 11),
// 5 uniform disk (Vogel golden-angle spiral, uPcfTaps points) rotated by a white-noise
// (uncorrelated) random angle per pixel.
uniform int   uPcfMode;
uniform float uPcfSigma;          // Gaussian: sigma as a fraction of the kernel radius
uniform int   uPcfTaps;           // Poisson / uniform disk: number of samples (1..16)
// Contact-hardening shadows (PCSS, Fernando 2005), on top of PCF: a blocker search finds the
// mean occluder depth, the penumbra width follows from the gap to the receiver and the
// light's angular size, and the PCF kernel is scaled to it.
uniform bool  uPcss;
uniform float uPcssTan;           // tan of the light's angular radius
uniform float uPcssSearch;        // blocker search radius, world units (also caps the penumbra)
uniform int   uPcssTaps;          // blocker search samples (1..16)
uniform highp sampler2DArray uShadowDepthRaw;  // the same depth map, read without compare
uniform mat4  uShadowInv[4];      // inverse of uShadowMats: shadow-map (uv, depth) -> world
// 0 nearest, 1 hardware bilinear: one compare lookup, only the sampler's filter differs.
// 2 PCF: a kernel of bilinear compare lookups. 3 VSM: variance shadow map.
// 4 EVSM: exponential variance shadow map (4 moments).
uniform int   uShadowFilter;
uniform highp sampler2DArray uVsmTex;  // VSM: blurred moments (E[z], E[z^2]); EVSM: of both warps; linear filtering
uniform float uVsmMinVariance;    // floor on the variance: fights acne on flat receivers
uniform float uVsmBleed;          // light-bleeding reduction: cut off p below this, rescale the rest
uniform vec2  uEvsmExp;           // EVSM: exponents (c+, c-) of the positive / negative warp

int cascadeOf(vec3 P) {
  float d = dot(P - uCascadeEye, uCascadeFwd);
  int c = 0;
  for (int i = 0; i < 3; i++) if (i + 1 < uCascades && d > uCascadeSplits[i]) c = i + 1;
  return c;
}

// Shadow map coordinates of world point P in cascade c: xy = uv, z = depth, w = 0 if outside the map.
vec4 shadowCoord(vec3 P, int c) {
  vec4 q = uShadowMats[c] * vec4(P, 1.0);
  if (q.w <= 0.0) return vec4(0.0);
  q.xyz /= q.w;
  if (any(lessThan(q.xy, vec2(0.0))) || any(greaterThan(q.xy, vec2(1.0)))) return vec4(0.0);
  return vec4(q.xy, min(q.z, 1.0), 1.0);
}

// One hardware compare lookup.
float shadowTap(vec3 P, int c) {
  vec4 q = shadowCoord(P, c);
  return q.w == 0.0 ? 1.0 : texture(uShadowTex, vec4(q.xy, float(c), q.z));
}

// Variance shadow map (Donnelly & Lauritzen 2006). The filtered moments give the mean and
// variance of the occluder depth around the lookup; Chebyshev's one-sided inequality
// bounds the fraction of it that is farther than the receiver: P(x >= t) <= var / (var + (t - mu)^2).
// Chebyshev's bound for one moment pair m = (E[x], E[x^2]) and receiver value t;
// minVar floors the variance (acne).
float chebyshev(vec2 m, float t, float minVar) {
  if (t <= m.x) return 1.0;
  float v = max(m.y - m.x * m.x, minVar);
  float d = t - m.x;
  return v / (v + d * d);
}

float vsmVisibility(vec3 P, int c) {
  vec4 q = shadowCoord(P, c);
  if (q.w == 0.0) return 1.0;
  float t = min(dot(P, uShadowDepthPlane.xyz) + uShadowDepthPlane.w, 1.0);
  vec4 m = texture(uVsmTex, vec3(q.xy, float(c)));
  float p;
  if (uShadowFilter == 4) {
    // EVSM (Lauritzen & McCool 2008): the same bound on exponentially warped depth. The warp
    // stretches depth differences, so a far occluder's spread barely reaches a receiver:
    // much less bleeding. Positive warp exp(c+ z) bounds from one side, the negative
    // -exp(-c- z) from the other; the tighter (smaller) one wins. The minimum variance is
    // scaled by the warp's slope, so it means the same thing in unwarped depth.
    float z = 2.0 * t - 1.0;
    float pos = exp(uEvsmExp.x * z), neg = -exp(-uEvsmExp.y * z);
    float sp = uEvsmExp.x * pos, sn = uEvsmExp.y * neg;
    p = min(chebyshev(m.xy, pos, uVsmMinVariance * sp * sp),
            chebyshev(m.zw, neg, uVsmMinVariance * sn * sn));
  } else {
    p = chebyshev(m.xy, t, uVsmMinVariance);
  }
  return clamp((p - uVsmBleed) / (1.0 - uVsmBleed), 0.0, 1.0);
}

// 16-point Poisson disk in the unit disk (minimum spacing ~0.3).
const vec2 POISSON[16] = vec2[16](
  vec2(-0.94201624, -0.39906216), vec2( 0.94558609, -0.76890725),
  vec2(-0.09418410, -0.92938870), vec2( 0.34495938,  0.29387760),
  vec2(-0.91588581,  0.45771432), vec2(-0.81544232, -0.87912464),
  vec2(-0.38277543,  0.27676845), vec2( 0.97484398,  0.75648379),
  vec2( 0.44323325, -0.97511554), vec2( 0.53742981, -0.47373420),
  vec2(-0.26496911, -0.41893023), vec2( 0.79197514,  0.19090188),
  vec2(-0.24188840,  0.99706507), vec2(-0.81409955,  0.91437590),
  vec2( 0.19984126,  0.78641367), vec2( 0.14383161, -0.14100790));

// White noise in [0, 1): an integer hash (PCG, Jarzynski & Olano 2020) of the pixel, so
// neighbouring pixels are uncorrelated (unlike interleaved gradient noise below).
float pcfWhiteNoise(vec3 P) {
#ifdef VERTEX_STAGE
  uvec3 v = floatBitsToUint(P);
#else
  uvec3 v = uvec3(uvec2(gl_FragCoord.xy), 0u);
#endif
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return float(v.x >> 8u) / 16777216.0;
}

// Random number in [0, 1) for the rotated Poisson kernel: per pixel in fragment shaders;
// vertex shaders have no gl_FragCoord, so there it is hashed from the world position.
float pcfNoise(vec3 P) {
#ifdef VERTEX_STAGE
  vec3 p = fract(P * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
#else
  // Interleaved gradient noise (Jimenez 2014).
  return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
#endif
}

// 4x4/4 dither offset, (0,0) (0,1) (1,1) or (1,0): from the pixel's position in its 2x2
// block, so each block covers all 16 taps; per vertex it is hashed from the world position.
vec2 pcfDither(vec3 P) {
#ifdef VERTEX_STAGE
  vec2 o = vec2(floor(pcfNoise(P) * 2.0), floor(pcfNoise(P + 17.0) * 2.0));
#else
  vec2 o = mod(floor(gl_FragCoord.xy), 2.0);
#endif
  o.y += o.x;
  if (o.y > 1.1) o.y = 0.0;
  return o;
}

// Axes of the plane perpendicular to the light: the kernels live there, in world units.
void lightPlane(out vec3 t, out vec3 b) {
  t = normalize(cross(abs(uLightDir.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), uLightDir));
  b = cross(uLightDir, t);
}

// PCF around Pb with the selected sampling pattern; width = kernel radius, world units.
// P (unbiased) seeds the per-pixel / per-vertex noise.
float pcfFilter(vec3 P, vec3 Pb, int c, float width) {
  if (width <= 0.0 || (uPcfMode < 2 && uShadowPcf == 0)) return shadowTap(Pb, c);
  vec3 t, b;
  lightPlane(t, b);
  float sum = 0.0, wsum = 0.0;
  if (uPcfMode == 4) {
    // The 4x4 grid has taps at -1.5, -0.5, 0.5, 1.5 steps; 1.5 steps = PCF width.
    vec2 o = pcfDither(P);
    float stp = width / 1.5;
    for (int k = 0; k < 4; k++) {
      vec2 d = (o + vec2(k == 0 || k == 2 ? -1.5 : 0.5, k < 2 ? 0.5 : -1.5)) * stp;
      sum += shadowTap(Pb + t * d.x + b * d.y, c);
    }
    return sum * 0.25;
  }
  if (uPcfMode >= 2) {
    // Poisson disk: blue-noise points in the unit disk, scaled to the kernel width.
    // Rotated: one random rotation per pixel trades the fixed pattern's banding for noise.
    mat2 rot = mat2(1.0);
    if (uPcfMode >= 3) {
      float a = 6.2831853 * (uPcfMode == 5 ? pcfWhiteNoise(P) : pcfNoise(P));
      float ca = cos(a), sa = sin(a);
      rot = mat2(ca, sa, -sa, ca);
    }
    float n = float(uPcfTaps);
    for (int k = 0; k < 16; k++) {
      if (k >= uPcfTaps) break;
      // Uniform: Vogel spiral, equal area per tap: r = sqrt((k + 0.5) / n), golden-angle steps.
      float fk = float(k), ga = fk * 2.3999632;
      vec2 d = uPcfMode == 5 ? sqrt((fk + 0.5) / n) * vec2(cos(ga), sin(ga)) : POISSON[k];
      vec2 o = rot * d * width;
      sum += shadowTap(Pb + t * o.x + b * o.y, c);
      wsum += 1.0;
    }
    return sum / wsum;
  }
  // Regular (2r+1)^2 grid; box weights, or Gaussian weights falling off from the center.
  float stp = width / float(uShadowPcf);
  float sigma = max(uPcfSigma * float(uShadowPcf), 1e-3);
  for (int i = -3; i <= 3; i++)
    for (int j = -3; j <= 3; j++) {
      if (abs(i) > uShadowPcf || abs(j) > uShadowPcf) continue;
      float w = uPcfMode == 1 ? exp(-float(i * i + j * j) / (2.0 * sigma * sigma)) : 1.0;
      sum += w * shadowTap(Pb + (t * float(i) + b * float(j)) * stp, c);
      wsum += w;
    }
  return sum / wsum;
}

// PCSS blocker search: mean linear light depth of the occluders within uPcssSearch of Pb
// (a rotated Poisson disk on the raw depths); -1 if there are none.
float pcssBlockerDepth(vec3 P, vec3 Pb, int c) {
  vec3 t, b;
  lightPlane(t, b);
  float a = 6.2831853 * pcfNoise(P + 3.1), ca = cos(a), sa = sin(a);
  mat2 rot = mat2(ca, sa, -sa, ca);
  float sum = 0.0, count = 0.0;
  for (int k = 0; k < 16; k++) {
    if (k >= uPcssTaps) break;
    vec2 o = rot * POISSON[k] * uPcssSearch;
    vec4 q = shadowCoord(Pb + t * o.x + b * o.y, c);
    if (q.w == 0.0) continue;
    float d = texture(uShadowDepthRaw, vec3(q.xy, float(c))).r;
    if (d >= q.z) continue;
    // Back to world (the map may be perspective-warped, so its depth isn't linear), then
    // to linear depth along the light.
    vec4 w = uShadowInv[c] * vec4(q.xy, d, 1.0);
    sum += dot(w.xyz / w.w, uShadowDepthPlane.xyz) + uShadowDepthPlane.w;
    count += 1.0;
  }
  return count > 0.0 ? sum / count : -1.0;
}

// 1 = lit, 0 = in shadow.
float shadowVisibility(vec3 P, vec3 N) {
  if (!uShadowMap) return 1.0;
  vec3 Pb = P + N * uShadowNormalBias + uLightDir * uShadowBias;
  int c = cascadeOf(P);
  if (uShadowFilter >= 3) return vsmVisibility(Pb, c);
  if (uShadowFilter < 2) return shadowTap(Pb, c);
  if (!uPcss) return pcfFilter(P, Pb, c, uShadowSoftness);
  float zb = pcssBlockerDepth(P, Pb, c);
  if (zb < 0.0) return 1.0;                        // no blockers nearby: fully lit
  // Penumbra half-width = distance from blocker to receiver along the light * tan(angular
  // radius). uShadowDepthPlane.xyz has length 1 / (world units per linear depth unit).
  float zr = dot(Pb, uShadowDepthPlane.xyz) + uShadowDepthPlane.w;
  float gap = max(zr - zb, 0.0) / length(uShadowDepthPlane.xyz);
  // "PCF width" is the narrowest kernel (right at contact).
  float width = clamp(gap * uPcssTan, uShadowSoftness, uPcssSearch);
  return pcfFilter(P, Pb, c, width);
}

// Cascade debug colors: red, green, blue, yellow.
vec3 cascadeTint(vec3 P) {
  if (!uShadowMap || !uCascadeDebug) return vec3(1.0);
  int c = cascadeOf(P);
  vec3 k = c == 0 ? vec3(1.0, 0.35, 0.35) : c == 1 ? vec3(0.35, 1.0, 0.35) : c == 2 ? vec3(0.4, 0.55, 1.0) : vec3(1.0, 0.95, 0.3);
  return k;
}

// GGX / Cook-Torrance microfacet BRDF (metal-roughness, as in glTF):
//   f = (1-F)(1-metal) base/pi + D G F / (4 N.L N.V)
// D: GGX (Trowbridge-Reitz) distribution, G: height-correlated Smith, F: Schlick.
// Same punctual-light convention as the other models (the pi of the Lambert term
// folded into the light), so the result is multiplied by pi * N.L * radiance.
// Returns diffuse and specular separately so the term toggles still work.
// Oren-Nayar (qualitative model, Oren & Nayar 1994): rough diffuse surfaces made of
// Lambertian V-cavities. Returns the factor that multiplies the Lambert term; 1 when
// sigma = 0. Rough surfaces look flatter: brighter toward the light-facing rim
// (backscatter), darker in the middle of the lit side.
float orenNayar(vec3 N, vec3 V, vec3 L, float NdotL, float NdotV, float sigma) {
  float s2 = sigma * sigma;
  float A = 1.0 - 0.5 * s2 / (s2 + 0.33);
  float B = 0.45 * s2 / (s2 + 0.09);
  // cos(phi_i - phi_r): angle between L and V projected onto the tangent plane.
  vec3 vt = V - N * NdotV, lt = L - N * NdotL;
  float lv = length(vt) * length(lt);
  float cosPhi = lv > 1e-6 ? max(dot(vt, lt) / lv, 0.0) : 0.0;
  // alpha = max(theta_i, theta_r), beta = min(...): sin(alpha) * tan(beta) from cosines.
  float cMin = min(NdotL, NdotV), cMax = max(max(NdotL, NdotV), 1e-4);
  float sinA = sqrt(1.0 - cMin * cMin);
  float tanB = sqrt(1.0 - cMax * cMax) / cMax;
  return A + B * cosPhi * sinA * tanB;
}

void ggx(vec3 N, vec3 V, vec3 L, float NdotL, vec3 base, out vec3 diffuse, out vec3 specular) {
  const float PI = 3.14159265;
  vec3 H = normalize(L + V);
  float NdotV = max(dot(N, V), 1e-4);
  float NdotH = max(dot(N, H), 0.0);
  float VdotH = max(dot(V, H), 0.0);
  float r = max(uRoughness, 0.03);                 // a perfect mirror has no visible highlight from a point light
  float a2 = r * r * r * r;                        // alpha^2, alpha = roughness^2
  float dd = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * dd * dd);
  // Visibility V = G / (4 N.L N.V), height-correlated Smith (Heitz 2014).
  // With masking off, G = 1: no microfacet self-shadowing, so the highlight
  // blows up toward grazing angles (the 1 / N.V factor is left uncompensated).
  float Vis;
  if (uGgxMasking) {
    float gv = NdotL * sqrt(NdotV * NdotV * (1.0 - a2) + a2);
    float gl = NdotV * sqrt(NdotL * NdotL * (1.0 - a2) + a2);
    Vis = 0.5 / max(gv + gl, 1e-5);
  } else {
    Vis = 0.25 / max(NdotL * NdotV, 1e-5);
  }
  vec3 F0 = mix(vec3(0.04), base, uMetalness);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdotH, 5.0);
  specular = PI * D * Vis * F * NdotL;
  diffuse = (1.0 - F) * (1.0 - uMetalness) * base * NdotL;  // metals have no diffuse
  // Oren-Nayar uses the same roughness slider, read as the slope deviation sigma in radians.
  if (uOrenNayar) diffuse *= orenNayar(N, V, L, NdotL, NdotV, uRoughness);
}

// model: 0 = Phong, 1 = Blinn-Phong, 2 = normalized Phong, 3 = normalized Blinn-Phong, 4 = GGX
// base: diffuse / base color (per pixel for textured surfaces), gloss: specular scale.
vec3 shadeCore(vec3 P, vec3 N, int model, vec3 base, float gloss) {
  N = normalize(N);
  vec3 V = normalize(uCamPos - P);
  if (uTwoSided && dot(N, V) < 0.0) N = -N;

  vec3 L = uLightDir;                              // directional: no position, no falloff
  vec3 radiance = uLightColor * uLightIntensity;

  float NdotL = max(dot(N, L), 0.0);
  float vis = NdotL > 0.0 ? shadowVisibility(P, N) : 1.0;  // the unlit side needs no lookup
  radiance *= vis;
  // Constant ambient light, or the sky's irradiance arriving around N.
  vec3 ambient = uIrrOn ? uIrrStrength * irradiance(N) : uKa * uAmbientColor;

  if (model == 4) {
    vec3 gd, gs;
    ggx(N, V, L, NdotL, base, gd, gs);
    gs *= gloss;
    if (uSpecOcclusion && NdotL <= 0.0) gs = vec3(0.0);
    // Ambient light is reflected by the material too: diffuse albedo + F0
    // (crude uniform-environment approximation; without it metals turn gray).
    // With IBL the specular part still uses irradiance, not prefiltered radiance.
    vec3 F0 = mix(vec3(0.04), base, uMetalness);
    ambient *= (1.0 - uMetalness) * 0.96 * base + F0 * gloss;
    return ambient * uTerms.x + gd * radiance * uTerms.y + gs * radiance * uTerms.z;
  }

  bool blinn = model == 1 || model == 3;
  float n = blinn ? uShininess * uBlinnExpScale : uShininess;
  float spec;
  if (!blinn) {
    vec3 R = reflect(-L, N);                       // Phong: reflection vs. view
    spec = pow(max(dot(R, V), 0.0), n);
  } else {
    vec3 H = normalize(L + V);                     // Blinn: half-vector vs. normal
    spec = pow(max(dot(N, H), 0.0), n);
  }
  // Normalized (energy-conserving) variants. The lobe is scaled so it integrates
  // to 1 over the hemisphere: modified Phong (n+2)/2pi, Blinn-Phong ~(n+8)/8pi.
  // The 1/pi cancels with the punctual-light convention (light color = what a
  // white Lambertian surface reflects head-on, so diffuse stays kd*N.L), and,
  // like any BRDF, the lobe is weighted by N.L. Wider lobes get dimmer and
  // tighter lobes get brighter, so total reflected energy stays constant.
  if (model == 2) spec *= (n + 2.0) / 2.0 * NdotL;
  if (model == 3) spec *= (n + 8.0) / 8.0 * NdotL;
  spec *= gloss;
  if (uSpecOcclusion && NdotL <= 0.0) spec = 0.0;

  // Sky irradiance is light like any other: the surface reflects it diffusely.
  if (uIrrOn) ambient *= uKd * base;
  else if (uAmbientTex) ambient *= base;
  vec3 diffuse = uKd * base * NdotL * radiance;
  vec3 specular = uKs * uSpecularColor * spec  * radiance;
  return ambient * uTerms.x + diffuse * uTerms.y + specular * uTerms.z;
}

vec3 shadeBase(vec3 P, vec3 N, int model, vec3 base, float gloss) {
  return shadeCore(P, N, model, base, gloss) * cascadeTint(P);
}
`;

// ------------------------------------------------------------------ mesh surface
// Base color of the model: a solid color, or procedural marble. Evaluated in
// normalized object space (model fitted into [-1, 1]), so the veins stick to the
// statue when it rotates.
const SURFACE = /* glsl */ `
uniform bool  uMarble;
uniform vec3  uVeinColor;
uniform float uVeinScale;      // vein bands per object unit
uniform float uVeinTurbulence; // how much noise bends the veins
uniform float uVeinSharpness;  // higher = thinner veins
uniform float uVeinAmount;     // vein contrast

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

// 3D value noise in [-1, 1].
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  vec2 e = vec2(1.0, 0.0);
  float n = mix(mix(mix(hash31(i),          hash31(i + e.xyy), u.x),
                    mix(hash31(i + e.yxy),  hash31(i + e.xxy), u.x), u.y),
                mix(mix(hash31(i + e.yyx),  hash31(i + e.xyx), u.x),
                    mix(hash31(i + e.yxx),  hash31(i + e.xxx), u.x), u.y), u.z);
  return n * 2.0 - 1.0;
}

float fbm(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}

// Classic turbulent-sine marble (Perlin 1985): parallel bands along a direction,
// bent by fractal noise; a band becomes a vein where the sine crosses zero.
vec3 marble(vec3 o) {
  vec3 p = o * uVeinScale;
  float t = dot(p, vec3(0.80, 0.28, 0.53)) + uVeinTurbulence * fbm(p * 0.7);
  float coarse = pow(1.0 - abs(sin(t * 3.14159)), uVeinSharpness);
  // A finer, fainter second vein network running another way.
  float t2 = dot(p, vec3(-0.35, 0.85, 0.40)) * 2.3 + uVeinTurbulence * 1.3 * fbm(p * 1.4 + 5.2);
  float fine = pow(1.0 - abs(sin(t2 * 3.14159)), uVeinSharpness * 2.0);
  float v = clamp(coarse + 0.45 * fine, 0.0, 1.0) * uVeinAmount;
  vec3 stone = uDiffuseColor * (0.95 + 0.05 * fbm(p * 2.0 + 3.1));   // soft cloudiness
  return mix(stone, uVeinColor, v);
}

vec3 meshBase(vec3 o) { return uMarble ? marble(o) : uDiffuseColor; }
`;

export const meshVS = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;     // in face mode: the triangle's face normal
layout(location = 2) in vec3 aFaceCenter; // face mode only: the triangle's centroid
uniform mat4 uModel, uView, uProj;
uniform mat4 uObjNorm;                    // file coords -> normalized object space (no rotation)
uniform mat3 uNormalMat;
out vec3 vWorldPos;
out vec3 vObjPos;
out vec3 vNormal;
out vec3 vColorA;
out vec3 vColorB;
flat out vec3 vFlatA;
flat out vec3 vFlatB;
#define VERTEX_STAGE
${LIGHTING}
${SURFACE}
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vObjPos = (uObjNorm * vec4(aPos, 1.0)).xyz;
  vNormal = uNormalMat * aNormal;
  if (uMode == 1) {
    vec3 base = meshBase(vObjPos);
    vColorA = shadeBase(vWorldPos, vNormal, uModelA, base, 1.0);
    vColorB = uSplit ? shadeBase(vWorldPos, vNormal, uModelB, base, 1.0) : vColorA;
  } else if (uMode == 2) {
    // All three vertices of a triangle carry the same centroid + face normal,
    // so this is one lighting evaluation per face; 'flat' stops interpolation.
    vec3 C = (uModel * vec4(aFaceCenter, 1.0)).xyz;
    vec3 base = meshBase((uObjNorm * vec4(aFaceCenter, 1.0)).xyz);
    vFlatA = shadeBase(C, vNormal, uModelA, base, 1.0);
    vFlatB = uSplit ? shadeBase(C, vNormal, uModelB, base, 1.0) : vFlatA;
  }
  gl_Position = uProj * uView * wp;
}`;

export const meshFS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vObjPos;
in vec3 vNormal;
in vec3 vColorA;
in vec3 vColorB;
flat in vec3 vFlatA;
flat in vec3 vFlatB;
uniform float uSplitX;
uniform bool  uGamma;
uniform int   uDebug;          // 0 shaded, 1 normals, 2 sky irradiance
uniform vec4  uClipPlane;      // mirror pass: discard world points with dot(xyz, P) + w < 0
uniform bool  uWire;           // wireframe overlay pass: flat red lines
out vec4 outColor;
${LIGHTING}
${SURFACE}
void main() {
  if (dot(uClipPlane.xyz, vWorldPos) + uClipPlane.w < 0.0) discard;
  if (uWire) { outColor = vec4(1.0, 0.0, 0.0, 1.0); return; }
  bool right = uSplit && gl_FragCoord.x >= uSplitX;
  int model = right ? uModelB : uModelA;
  vec3 c;
  if (uDebug == 1) {
    outColor = vec4(normalize(vNormal) * 0.5 + 0.5, 1.0);
    return;
  }
  if (uDebug == 2) {
    vec3 e = irradiance(normalize(vNormal));
    outColor = vec4(uGamma ? pow(e, vec3(1.0 / 2.2)) : e, 1.0);
    return;
  }
  if (uMode == 1) c = right ? vColorB : vColorA;
  else if (uMode == 2) c = right ? vFlatB : vFlatA;
  else c = shadeBase(vWorldPos, vNormal, model, meshBase(vObjPos), 1.0);
  if (uGamma) c = pow(max(c, 0.0), vec3(1.0 / 2.2));
  outColor = vec4(c, 1.0);
}`;

export const lightVS = /* glsl */ `#version 300 es
uniform mat4 uViewProj;
uniform vec3 uLightPos;
uniform float uSize;
void main() { gl_Position = uViewProj * vec4(uLightPos, 1.0); gl_PointSize = uSize; }`;

export const lightFS = /* glsl */ `#version 300 es
precision highp float;
uniform vec3 uColor;
out vec4 outColor;
void main() {
  float r = length(gl_PointCoord - 0.5);
  if (r > 0.5) discard;
  outColor = vec4(mix(uColor, vec3(1.0), smoothstep(0.35, 0.0, r)), 1.0);
}`;

// ------------------------------------------------------------------ water
// Sum of directional sine waves (deep-water dispersion). Returns
// vec3(height, dh/dx, dh/dz), normalized so the height range is roughly [-1, 1].
const WAVES = /* glsl */ `
uniform float uTime;
uniform float uWaveLen;      // wavelength of the largest wave (world units)
uniform float uWaveSpeed;
uniform float uWaveDir;      // radians
uniform float uWaveSpread;   // radians of directional spread between octaves
uniform int   uWaveCount;
uniform float uWaveFalloff;  // amplitude multiplier per octave
uniform float uWaveHeight;   // geometric displacement (world units)

// Bump detail: layered gradient noise, normal-only.
uniform float uBump;           // overall bump slope strength
uniform float uBumpScale;      // frequency of the largest layer (cycles per world unit)
uniform int   uBumpLayers;
uniform float uBumpLacunarity; // scale ratio between layers (non-integer avoids alignment)
uniform float uBumpGain;       // amplitude ratio between layers
uniform float uBumpSpeed;

vec3 waves(vec2 p) {
  vec3 r = vec3(0.0);
  float A = 1.0, sumA = 0.0, L = uWaveLen;
  for (int i = 0; i < 12; i++) {
    if (i >= uWaveCount) break;
    float a = uWaveDir + uWaveSpread * (fract(float(i) * 0.618034) * 2.0 - 1.0);
    vec2 D = vec2(cos(a), sin(a));
    float k = 6.2831853 / L;
    float w = sqrt(9.8 * k) * uWaveSpeed;
    float ph = dot(D, p) * k + uTime * w + float(i) * 1.37;
    r.x  += A * sin(ph);
    r.yz += A * k * D * cos(ph);
    sumA += A;
    A *= uWaveFalloff;
    L *= 0.68;
  }
  return r / max(sumA, 1e-4);
}

// Hash without sine (Dave Hoskins), stable at large coordinates.
vec2 hash22(vec2 p) {
  vec3 p3 = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
}

// 2D gradient noise with analytic derivatives -> vec3(value, d/dx, d/dy).
vec3 noised(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u  = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec2 ga = hash22(i), gb = hash22(i + vec2(1, 0)), gc = hash22(i + vec2(0, 1)), gd = hash22(i + vec2(1, 1));
  float va = dot(ga, f), vb = dot(gb, f - vec2(1, 0)), vc = dot(gc, f - vec2(0, 1)), vd = dot(gd, f - vec2(1, 1));
  float k = va - vb - vc + vd;
  return vec3(va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k,
              ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
                 + du * (u.yx * k + vec2(vb, vc) - va));
}

// Sum of bump layers at different scales. Each layer is rotated by the golden
// angle, scaled by a non-integer ratio and drifts in its own direction, so their
// patterns never line up and no repeat is visible. Returns the surface slope.
vec2 bumpSlope(vec2 p) {
  vec2 slope = vec2(0.0);
  float a = 1.0, sumA = 0.0, freq = uBumpScale;
  for (int i = 0; i < 8; i++) {
    if (i >= uBumpLayers) break;
    float fi = float(i);
    float th = fi * 2.39996;                                   // golden angle
    mat2 R = mat2(cos(th), sin(th), -sin(th), cos(th));
    float da = uWaveDir + 0.8 * sin(fi * 1.7);                 // drift roughly with the wind
    vec2 drift = vec2(cos(da), sin(da)) * uBumpSpeed * uTime / sqrt(freq / uBumpScale);
    vec2 q = R * ((p - drift) * freq) + fi * 17.13;            // offset decorrelates layers
    // Layer height ~ a/freq * n(q)  =>  slope = a * R^T * grad(n): scale-independent.
    slope += a * (transpose(R) * noised(q).yz);
    sumA += a;
    a *= uBumpGain;
    freq *= uBumpLacunarity;
  }
  return slope / max(sumA, 1e-4);
}

// Normal = geometric slope of the swell + normal-only bump detail.
vec3 waterNormal(vec3 w, vec2 p) {
  vec2 slope = w.yz * uWaveHeight + bumpSlope(p) * uBump;
  return normalize(vec3(-slope.x, 1.0, -slope.y));
}

// ------------------------------------------------ bathroom tile floor (procedural)
uniform int   uGround;         // 0 water, 1 tiles, 2 plain plane
uniform int   uTilePattern;    // 0 grid, 1 checker, 2 running bond (brick)
uniform float uTileSize;       // world units
uniform float uGroutWidth;     // world units
uniform float uTileBevel;      // width of the rounded tile edge, world units
uniform float uTileVariation;  // per-tile brightness jitter
uniform float uGroutGloss;     // specular scale in the grout (tiles are 1)
uniform vec3  uTileColor;
uniform vec3  uTileColor2;     // checker
uniform vec3  uGroutColor;

// Returns the base color; N = surface normal, gloss = specular scale.
// aa = filter width in world units (0 in the vertex shader: no derivatives there).
vec3 tiles(vec2 p, float aa, out vec3 N, out float gloss) {
  vec2 q = p / uTileSize;
  if (uTilePattern == 2) q.x += 0.5 * mod(floor(q.y), 2.0);   // offset every other row
  vec2 id = floor(q), f = fract(q) - 0.5;
  vec2 a = abs(f);
  float edge = 0.5 - max(a.x, a.y);                          // distance to the tile border (tile units)
  float g = 0.5 * uGroutWidth / uTileSize;                   // half grout joint
  float w = max(aa / uTileSize, 1e-5);
  float inTile = smoothstep(g - w, g + w, edge);              // 1 on the tile, 0 in the grout
  // Rounded edge: the glazed surface curves down into the joint, tilting the normal outward.
  float t = clamp((edge - g) / max(uTileBevel / uTileSize, 1e-5), 0.0, 1.0);
  float slope = uTileBevel > 0.0 ? 1.2 * (1.0 - t) * (1.0 - t) * inTile : 0.0;
  vec2 dir = a.x > a.y ? vec2(sign(f.x), 0.0) : vec2(0.0, sign(f.y));
  N = normalize(vec3(dir.x * slope, 1.0, dir.y * slope));
  vec3 c = (uTilePattern == 1 && mod(id.x + id.y, 2.0) > 0.5) ? uTileColor2 : uTileColor;
  float h = hash22(id + 0.37).x;                              // per-tile [-1, 1]
  c *= 1.0 + uTileVariation * h;
  gloss = mix(uGroutGloss, 1.0, inTile);
  return mix(uGroutColor, c, inTile);
}

// Ground surface at p (w = waves(p)): normal, base color and specular scale.
void ground(vec2 p, vec3 w, float aa, out vec3 N, out vec3 base, out float gloss) {
  if (uGround == 1) base = tiles(p, aa, N, gloss);
  else if (uGround == 2) { N = vec3(0.0, 1.0, 0.0); base = uDiffuseColor; gloss = 1.0; }
  else { N = waterNormal(w, p); base = uDiffuseColor; gloss = 1.0; }
}
`;

export const waterVS = /* glsl */ `#version 300 es
layout(location = 0) in vec2 aGrid;        // [-1, 1]^2
layout(location = 1) in vec2 aFaceCenter;  // face mode only: centroid of the grid triangle
uniform mat4 uView, uProj;
uniform float uWaterY, uWaterSize;
out vec3 vWorldPos;
out vec3 vColorA;
out vec3 vColorB;
flat out vec3 vFlatA;
flat out vec3 vFlatB;
flat out vec3 vFlatN;
#define VERTEX_STAGE
${LIGHTING}
${WAVES}
void main() {
  vec2 p = aGrid * uWaterSize;
  vec3 w = waves(p);
  vec3 P = vec3(p.x, uWaterY + uWaveHeight * w.x, p.y);
  vWorldPos = P;
  vec3 N, base; float gloss;
  if (uMode == 1) {
    ground(p, w, 0.0, N, base, gloss);
    vColorA = shadeBase(P, N, uModelA, base, gloss);
    vColorB = uSplit ? shadeBase(P, N, uModelB, base, gloss) : vColorA;
  } else if (uMode == 2) {
    // One evaluation per triangle: surface point, normal and color at its centroid.
    vec2 c = aFaceCenter * uWaterSize;
    vec3 wc = waves(c);
    vec3 C = vec3(c.x, uWaterY + uWaveHeight * wc.x, c.y);
    ground(c, wc, 0.0, vFlatN, base, gloss);
    vFlatA = shadeBase(C, vFlatN, uModelA, base, gloss);
    vFlatB = uSplit ? shadeBase(C, vFlatN, uModelB, base, gloss) : vFlatA;
  }
  gl_Position = uProj * uView * vec4(P, 1.0);
}`;

export const waterFS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vColorA;
in vec3 vColorB;
flat in vec3 vFlatA;
flat in vec3 vFlatB;
flat in vec3 vFlatN;
uniform float uSplitX;
uniform bool  uGamma;
uniform int   uDebug;
uniform vec3  uBg;            // display-space background, for edge fade
uniform float uWaterSize;
uniform vec4  uClipPlane;     // mirror pass: discard world points with dot(xyz, P) + w < 0
uniform bool  uWire;          // wireframe overlay pass: flat red lines
out vec4 outColor;
${LIGHTING}
${WAVES}
void main() {
  if (uWire) { outColor = vec4(1.0, 0.0, 0.0, 1.0); return; }
  bool right = uSplit && gl_FragCoord.x >= uSplitX;
  int model = right ? uModelB : uModelA;
  vec2 p = vWorldPos.xz;
  float aa = length(fwidth(p));                 // outside branches: derivatives need uniform control flow
  if (dot(uClipPlane.xyz, vWorldPos) + uClipPlane.w < 0.0) discard;
  vec3 N, base; float gloss;
  ground(p, waves(p), aa, N, base, gloss);      // per-pixel normal (bump / tile bevel) and color
  if (uMode == 2) N = vFlatN;
  vec3 c;
  if (uDebug == 1) c = N * 0.5 + 0.5;
  else if (uDebug == 2) c = uGamma ? pow(irradiance(N), vec3(1.0 / 2.2)) : irradiance(N);
  else {
    if (uMode == 1) c = right ? vColorB : vColorA;
    else if (uMode == 2) c = right ? vFlatB : vFlatA;
    else c = shadeBase(vWorldPos, N, model, base, gloss);
    if (uGamma) c = pow(max(c, 0.0), vec3(1.0 / 2.2));
  }
  float fade = smoothstep(uWaterSize, uWaterSize * 0.45, length(vWorldPos.xz));
  outColor = vec4(mix(uBg, c, fade), 1.0);
}`;

// ------------------------------------------------------------------ mirror
// Flat-colored quads: the glass (multiplied over the reflection) and the frame.
export const mirrorVS = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;   // world space
uniform mat4 uViewProj;
void main() { gl_Position = uViewProj * vec4(aPos, 1.0); }`;

export const mirrorFS = /* glsl */ `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

// ------------------------------------------------------------------ stencil shadow volumes
// Every mesh vertex exists twice: w = 1 stays on the surface, w = 0 is pushed away from
// the light by uExtrude (a finite "infinity" that stays inside the far plane).
// w = 0.5 (foliage): the near cap is nudged away from the light by uCapOffset, so it lies
// just behind the leaf it was built from and doesn't shadow the leaf's own lit side.
export const shadowVS = /* glsl */ `#version 300 es
layout(location = 0) in vec4 aPos;
uniform mat4 uModel, uViewProj;
uniform vec3 uLightDir;      // unit, toward the light
uniform float uExtrude;
uniform float uCapOffset;
uniform float uZBias;        // debug lines (silhouette edges): pulled toward the camera in NDC depth
void main() {
  vec3 P = (uModel * vec4(aPos.xyz, 1.0)).xyz;
  if (aPos.w < 0.25) P -= uLightDir * uExtrude;   // parallel rays: every vertex moves the same way
  else if (aPos.w < 0.75) P -= uLightDir * uCapOffset;
  gl_Position = uViewProj * vec4(P, 1.0);
  gl_Position.z -= uZBias * gl_Position.w;
}`;

export const shadowFS = /* glsl */ `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

// ------------------------------------------------------------------ CIE clear sky
// Full-screen triangle at infinity: every pixel reconstructs its world-space view
// ray from the inverse view-projection, so the mirror pass (mirrored view) shows
// the correctly reflected sky for free. Also used to rasterize cubemap faces.
export const skyVS = /* glsl */ `#version 300 es
out vec2 vNdc;
void main() {
  vNdc = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
  gl_Position = vec4(vNdc, 1.0, 1.0);
}`;

// Relative luminance of the CIE standard clear sky (CIE S 011, the 1973 formula):
//   L(theta, gamma) / Lz = f(gamma) phi(theta) / (f(theta_s) phi(0))
//   f(g)   = 0.91 + 10 e^(-3g) + 0.45 cos^2 g   (scattering indicatrix: sun aureole)
//   phi(t) = 1 - e^(-0.32 / cos t)              (gradation: brighter toward the horizon)
// theta = zenith angle of the view ray, gamma = angle between ray and sun,
// theta_s = sun zenith angle. The model gives luminance only; color comes from a
// zenith -> horizon tint that whitens around the sun.
const SKY = /* glsl */ `
uniform vec3  uSunDir;       // unit vector toward the sun (= the light)
uniform vec3  uZenith;       // linear tint at the zenith
uniform vec3  uHorizon;      // linear tint at the horizon
uniform float uExposure;

float indicatrix(float g) { float c = cos(g); return 0.91 + 10.0 * exp(-3.0 * g) + 0.45 * c * c; }
float gradation(float cosT) { return 1.0 - exp(-0.32 / max(cosT, 1e-3)); }

// Linear sky radiance along d (upper hemisphere; d.y is clamped to the horizon).
// The formula is defined for a sun above the horizon: clamp it there, and fade
// the whole sky down as the light sinks below (a crude twilight).
vec3 skyRadiance(vec3 d) {
  vec3 s = uSunDir;
  float day = smoothstep(-0.12, 0.05, s.y);
  s = normalize(vec3(s.x, max(s.y, 0.01), s.z));
  float cosT = max(d.y, 0.0);
  float gam = acos(clamp(dot(d, s), -1.0, 1.0));
  float Y = indicatrix(gam) * gradation(cosT) / (indicatrix(acos(s.y)) * gradation(1.0));
  vec3 tint = mix(uZenith, uHorizon, pow(1.0 - cosT, 3.0));
  tint = mix(tint, vec3(1.0), 0.7 * exp(-4.0 * gam));       // aureole is whiter
  return tint * Y * uExposure * mix(0.05, 1.0, day);
}

// Direction through cubemap face f at face NDC p (GL cube map conventions).
vec3 cubeDir(int f, vec2 p) {
  vec3 d = f == 0 ? vec3( 1.0, -p.y, -p.x) : f == 1 ? vec3(-1.0, -p.y,  p.x)
         : f == 2 ? vec3( p.x,  1.0,  p.y) : f == 3 ? vec3( p.x, -1.0, -p.y)
         : f == 4 ? vec3( p.x, -p.y,  1.0) :          vec3(-p.x, -p.y, -1.0);
  return normalize(d);
}
`;

export const skyFS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vNdc;
uniform mat4  uInvViewProj;
uniform float uSunSize;      // angular radius of the sun disk, radians (0 = none)
uniform vec3  uBg;           // display-space color below the horizon (matches the ground fade)
uniform bool  uGamma;
out vec4 outColor;
${SKY}
void main() {
  vec4 a = uInvViewProj * vec4(vNdc, -1.0, 1.0);
  vec4 b = uInvViewProj * vec4(vNdc,  1.0, 1.0);
  vec3 d = normalize(b.xyz / b.w - a.xyz / a.w);
  vec3 c = 1.0 - exp(-skyRadiance(d));                      // soft tone map, display only
  float gam = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
  if (uSunSize > 0.0) {
    float disk = smoothstep(uSunSize, uSunSize * 0.8, gam) * step(0.0, uSunDir.y);
    c = mix(c, vec3(1.0, 0.97, 0.9), disk);
  }
  if (uGamma) c = pow(c, vec3(1.0 / 2.2));
  // Below the horizon: the scene background (the ground fades into it).
  c = mix(uBg, c, smoothstep(-0.015, 0.005, d.y));
  outColor = vec4(c, 1.0);
}`;

// ------------------------------------------------------------------ sky irradiance (IBL)
// Pass 1: linear sky radiance into a cubemap (no tone map, no sun disk: the sun is
// already the direct light). Below the horizon: a constant ground-bounce radiance.
export const skyBakeFS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vNdc;
uniform int  uFace;
uniform vec3 uGround;        // linear radiance of the lower hemisphere
out vec4 outColor;
${SKY}
void main() {
  vec3 d = cubeDir(uFace, vNdc);
  outColor = vec4(mix(uGround, skyRadiance(d), smoothstep(-0.02, 0.02, d.y)), 1.0);
}`;

// Pass 2: cosine convolution. Per output normal N:
//   E(N) / pi = 1/pi * integral L(w) max(N.w, 0) dw = mean of L over cosine-weighted samples,
// i.e. what a white Lambertian surface reflects (same convention as the point light).
// Stratified cosine-weighted samples; each one reads a radiance mip whose texel
// footprint matches the sample's solid angle, which keeps the result smooth.
export const irradianceFS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vNdc;
uniform int   uFace;
uniform highp samplerCube uRadiance;
uniform float uRadianceSize; // base level face size, texels
out vec4 outColor;
${SKY}
void main() {
  const int NT = 16, NP = 32;
  const float PI = 3.14159265;
  vec3 N = cubeDir(uFace, vNdc);
  vec3 up = abs(N.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(up, N)), B = cross(N, T);
  float texelSA = 4.0 * PI / (6.0 * uRadianceSize * uRadianceSize);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < NT; i++)
    for (int j = 0; j < NP; j++) {
      float u1 = (float(i) + 0.5) / float(NT), u2 = (float(j) + 0.5) / float(NP);
      float r = sqrt(u1), phi = 2.0 * PI * u2, cosT = sqrt(1.0 - u1);
      vec3 w = T * (r * cos(phi)) + B * (r * sin(phi)) + N * cosT;
      float sampleSA = PI / (float(NT * NP) * max(cosT, 1e-3));  // 1 / (count * pdf)
      float lod = max(0.5 * log2(sampleSA / texelSA) + 1.0, 0.0);
      sum += textureLod(uRadiance, w, lod).rgb;
    }
  outColor = vec4(sum / float(NT * NP), 1.0);
}`;

// Debug view: one cubemap face per call, drawn into a small viewport tile (skyVS
// covers it). Faces show their stored image (t down), so in the horizontal cross
//          +Y
//   -X  +Z  +X  -Z
//          -Y
// every shared edge lines up.
export const cubeFaceFS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vNdc;
uniform int   uFace;
uniform highp samplerCube uCube;
uniform float uCubeExposure;
uniform bool  uGamma;
out vec4 outColor;
${SKY}
void main() {
  vec3 c = textureLod(uCube, cubeDir(uFace, vec2(vNdc.x, -vNdc.y)), 0.0).rgb * uCubeExposure;
  if (uGamma) c = pow(c, vec3(1.0 / 2.2));
  outColor = vec4(c, 1.0);
}`;

// Debug view of the shadow map, drawn into a square viewport (skyVS covers it), read
// through a non-comparing sampler. Depth is linear (orthographic): near = bright.
export const shadowViewFS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vNdc;
uniform highp sampler2DArray uDepthTex;
uniform highp sampler2DArray uVsmTex;
uniform bool uVsm;                // show the (blurred) VSM mean depth instead
uniform float uEvsmPos;           // > 0: EVSM, the stored mean is exp(uEvsmPos * (2z - 1)): unwarp it
uniform int uLayer;               // cascade
out vec4 outColor;
void main() {
  vec2 uv = vNdc * 0.5 + 0.5;
  vec3 c = vec3(uv, float(uLayer));
  float z = uVsm ? texture(uVsmTex, c).r : texture(uDepthTex, c).r;
  if (uVsm && uEvsmPos > 0.0) z = (log(max(z, 1e-30)) / uEvsmPos + 1.0) * 0.5;
  if (uVsm && z > 0.9999) z = 1.0;
  // Texels no caster was rendered into (cleared to 1) are dark blue.
  outColor = vec4(z >= 1.0 ? vec3(0.03, 0.04, 0.09) : vec3(1.0 - z), 1.0);
}`;

// Depth-only pass into the shadow map.
// vLightDepth: linear depth along the light (for VSM), unaffected by PSM / LiSPSM warps.
export const shadowDepthVS = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uModel, uViewProj;
uniform vec4 uShadowDepthPlane;
out float vLightDepth;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vLightDepth = dot(wp.xyz, uShadowDepthPlane.xyz) + uShadowDepthPlane.w;
  gl_Position = uViewProj * wp;
}`;

export const shadowDepthFS = /* glsl */ `#version 300 es
precision highp float;
void main() {}`;

// Moments written by the VSM / EVSM passes for linear light depth z (also the foliage pass).
// VSM: (z, z^2 + derivative term, -, -). EVSM: the same for the warped depths
// exp(c+ z') and -exp(-c- z'), z' = 2z - 1 in [-1, 1]. Call before any discard (derivatives).
const MOMENTS = /* glsl */ `
uniform bool uEvsm;
uniform vec2 uEvsmExp;
vec2 momentPair(float x) {
  float dx = dFdx(x), dy = dFdy(x);
  return vec2(x, x * x + 0.25 * (dx * dx + dy * dy));
}
vec4 shadowMoments(float z) {
  if (!uEvsm) return vec4(momentPair(z), 0.0, 1.0);
  float w = 2.0 * z - 1.0;
  return vec4(momentPair(exp(uEvsmExp.x * w)), momentPair(-exp(-uEvsmExp.y * w)));
}
`;

// VSM pass: the two moments of the linear depth along the light. The derivative term
// adds the depth variance within the pixel's footprint (Lauritzen), which removes most
// acne on surfaces slanted to the light.
export const vsmDepthFS = /* glsl */ `#version 300 es
precision highp float;
in float vLightDepth;
out vec4 outColor;
${MOMENTS}
void main() {
  outColor = shadowMoments(vLightDepth);
}`;

// One axis of a separable Gaussian blur over the moments (skyVS covers the viewport).
// Moments can be filtered linearly, which is the point of VSM; depth values can't.
export const vsmBlurFS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vNdc;
uniform highp sampler2DArray uSrc;
uniform int  uLayer;             // cascade being blurred
uniform vec2 uStep;              // one texel along the blur axis, in uv
uniform int  uRadius;            // taps on each side
out vec4 outColor;
void main() {
  vec2 uv = vNdc * 0.5 + 0.5;
  float sigma = max(float(uRadius) * 0.5, 0.5);
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int i = -16; i <= 16; i++) {
    if (abs(i) > uRadius) continue;
    float w = exp(-float(i * i) / (2.0 * sigma * sigma));
    sum += w * texture(uSrc, vec3(uv + float(i) * uStep, float(uLayer)));
    wsum += w;
  }
  outColor = sum / wsum;
}`;

// ------------------------------------------------------------------ tree foliage
// Alpha-tested cards: the texture's alpha is a mask (discard below the cutoff), no
// blending, so cards sort-free and write depth like opaque geometry. Lit per fragment
// with the same shadeBase() as everything else.
// Leaf normals: a flat card looks like a flat card, so the normal is bent toward the
// direction from the crown center (uLeafBend 0 = card normal, 1 = sphere-like crown).
export const leafVS = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 3) in vec2 aUv;
uniform mat4 uModel, uView, uProj;
uniform mat3 uNormalMat;
out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = uNormalMat * aNormal;
  vUv = aUv;
  gl_Position = uProj * uView * wp;
}`;

export const leafFS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
uniform float uSplitX;
uniform bool  uGamma;
uniform int   uDebug;
uniform vec4  uClipPlane;
uniform highp sampler2D uLeafTex;   // sRGB color + alpha mask
uniform float uAlphaCut;
uniform vec3  uCrown;               // crown center, world space
uniform float uLeafBend;
uniform bool  uWire;                // wireframe overlay pass: card edges in red, no alpha test
out vec4 outColor;
${LIGHTING}
void main() {
  if (dot(uClipPlane.xyz, vWorldPos) + uClipPlane.w < 0.0) discard;
  if (uWire) { outColor = vec4(1.0, 0.0, 0.0, 1.0); return; }
  vec4 t = texture(uLeafTex, vUv);
  if (t.a < uAlphaCut) discard;
  vec3 Nc = normalize(vNormal), S = normalize(vWorldPos - uCrown);
  if (dot(Nc, S) < 0.0) Nc = -Nc;                 // card normal on the outer side
  vec3 N = normalize(mix(Nc, S, uLeafBend));
  if (uDebug == 1) { outColor = vec4(N * 0.5 + 0.5, 1.0); return; }
  if (uDebug == 2) { vec3 e = irradiance(N); outColor = vec4(uGamma ? pow(e, vec3(1.0 / 2.2)) : e, 1.0); return; }
  bool right = uSplit && gl_FragCoord.x >= uSplitX;
  vec3 base = (uGamma ? pow(t.rgb, vec3(2.2)) : t.rgb) * uDiffuseColor;   // diffuse color tints the texture
  vec3 c = shadeBase(vWorldPos, N, right ? uModelB : uModelA, base, 1.0);
  if (uGamma) c = pow(max(c, 0.0), vec3(1.0 / 2.2));
  outColor = vec4(c, 1.0);
}`;

// Foliage into the shadow map: same alpha cutout, so the shadow has the leaves' shape.
// Writes the VSM moments too (ignored when only a depth buffer is attached).
export const leafDepthVS = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 3) in vec2 aUv;
uniform mat4 uModel, uViewProj;
uniform vec4 uShadowDepthPlane;
out vec2 vUv;
out float vLightDepth;
void main() {
  vUv = aUv;
  vec4 wp = uModel * vec4(aPos, 1.0);
  vLightDepth = dot(wp.xyz, uShadowDepthPlane.xyz) + uShadowDepthPlane.w;
  gl_Position = uViewProj * wp;
}`;

export const leafDepthFS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
in float vLightDepth;
uniform highp sampler2D uLeafTex;
uniform float uAlphaCut;
out vec4 outColor;
${MOMENTS}
void main() {
  vec4 m = shadowMoments(vLightDepth);   // derivatives before the discard
  if (texture(uLeafTex, vUv).a < uAlphaCut) discard;
  outColor = m;
}`;
