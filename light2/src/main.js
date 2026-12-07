import * as M from './math.js';
import { meshVS, meshFS, lightVS, lightFS, waterVS, waterFS, mirrorVS, mirrorFS, shadowVS, shadowFS, skyVS, skyFS, skyBakeFS, irradianceFS, cubeFaceFS, shadowViewFS, shadowDepthVS, shadowDepthFS, vsmDepthFS, vsmBlurFS, leafVS, leafFS, leafDepthVS, leafDepthFS } from './shaders.js';
import { buildTree, leafTexture } from './tree.js';
import { loadMesh, torusKnot, box, sphere, pyramid, torus } from './loaders.js';

// Selectable assets. `urls` are tried in order, so a higher-resolution file dropped
// into models/ takes precedence over the bundled fallback.
const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
const ASSETS = {
  victory: {
    name: 'Winged Victory (Nike of Samothrace)',
    urls: ['models/winged_victory.glb', 'models/winged_victory.obj', 'models/winged_victory.stl', 'models/winged_victory_lowpoly.obj'],
    credit: (url) => url.endsWith('_lowpoly.obj')
      ? `low-poly version by ${link('https://github.com/Lemente/statue_samothrace', 'Lemente')} (MIT), from the scan by ${link('https://www.thingiverse.com/thing:196038', 'Cosmo Wenman')} (CC BY)`
      : `scan by ${link('https://sketchfab.com/3d-models/winged-victory-of-samothrace-4edd6459f2834e7ab0b395e71cee2513', 'Cosmo Wenman')} (CC BY)`,
  },
  venus: {
    name: 'Venus de Milo',
    urls: ['models/venus_de_milo.glb'],
    credit: () => `scan by ${link('https://sketchfab.com/3d-models/venus-de-milo-903aa69c782a46619615e6df382c8045', 'chiwei & Lanzi Luo')} (CC BY 4.0)`,
  },
  lady: {
    name: 'lady',
    urls: ['models/lady.glb'],
    credit: () => `3D model of R. Iodko's "Girl with an Oar" (1936), converted from the supplied STL by tools/stl_to_glb.py`,
  },
  knot: { name: 'Torus knot', make: torusKnot },
};

// ------------------------------------------------------------------ parameters
const MODELS = {
  phong: { id: 0, name: 'Phong (R·V)', short: 'Phong' },
  blinn: { id: 1, name: 'Blinn-Phong (N·H)', short: 'Blinn-Phong' },
  nphong: { id: 2, name: 'Normalized Phong', short: 'Normalized Phong' },
  nblinn: { id: 3, name: 'Normalized Blinn-Phong', short: 'Normalized Blinn-Phong' },
  ggx: { id: 4, name: 'GGX (Cook-Torrance)', short: 'GGX' },
};
const MODEL_OPTIONS = Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, m.name]));
// Metals: diffuse color is also GGX's F0 (measured reflectance, sRGB); the Phong models get
// a weak diffuse and a strong, tinted specular. Gold is the model's default material.
const GOLD = { kd: 0.45, diffuseColor: '#ffd27a', ks: 1.1, specularColor: '#ffe2a0', shininess: 90, ka: 0.1, ambientColor: '#ffd27a', roughness: 0.22, metalness: 1 };
const COPPER = { kd: 0.45, diffuseColor: '#f7a98a', ks: 1.0, specularColor: '#ffc4a8', shininess: 70, ka: 0.1, ambientColor: '#f7a98a', roughness: 0.3, metalness: 1 };

const DEFAULTS = {
  asset: 'venus',
  shadingModel: 'ggx', split: false, splitLeft: 'phong', splitRight: 'blinn', splitPos: 0.5, evalMode: 'fragment',
  ...GOLD,   // the model's material
  blinnMatch: false, specOcclusion: true, ggxMasking: true, orenNayar: false,
  // procedural marble (stone color = diffuse color)
  material: 'solid', veinColor: '#57514a', veinScale: 1.4, veinTurbulence: 2.5, veinSharpness: 10, veinAmount: 0.8,
  // directional light, coming from (azimuth, elevation)
  lightColor: '#ffffff', lightIntensity: 1.2,
  lightAzimuth: 40, lightElevation: 35, lightOrbit: false, lightSpeed: 30,
  ambientOn: true, diffuseOn: true, specularOn: true,
  debug: 'shaded', twoSided: true, gamma: true,
  autoRotate: false, rotateSpeed: 15, upAxis: 'Y', flipZ: false,
  bg: '#16181d', showLight: true, fov: 40, wireframe: false,
  // FPS-like free camera: WASD (+ Q/E down/up, Shift faster), drag to look
  freeCam: true, freeCamSpeed: 3,
  // CIE clear sky dome, sun = light direction
  skyOn: false, skyZenith: '#3b74c9', skyHorizon: '#c9dcef', skyExposure: 1, skySunSize: 1.5,
  // ambient from the sky's irradiance cubemap (replaces ka * ambient color)
  irrOn: true, irrStrength: 0.35, skyGround: '#4a443c',
  // overlay: the baked cubemap's 6 faces unfolded as a cross
  cubeView: 'off', cubeExposure: 1, cubeTile: 96,
  // tiling: replicate the scene objects (model, props, tree) in a grid on the ground
  tileOn: false, tilesX: 3, tilesY: 3, tileSpacing: 7,
  // ground: water or bathroom tiles (waterOn / waterOffset / waterSize apply to both)
  ground: 'plane', waterOn: true, waterOffset: -0.02, waterSize: 6,
  tilePattern: 'grid', tileSize: 0.25, groutWidth: 0.012, tileBevel: 0.02, tileVariation: 0.04,
  tileColor: '#e9eef0', tileColor2: '#2f6f7a', groutColor: '#8c9294', groutGloss: 0.1,
  planeColor: '#a39d94', planeKa: 0.2, planeKd: 0.85, planeKs: 0.12, planeSpecColor: '#ffffff', planeShininess: 12, planeRoughness: 0.7, planeMetalness: 0,
  // rough dielectric boxes and spheres around the model
  propsOn: true, propSpread: 1, propBoxColor: '#b06a4f', propSphereColor: '#7f97a3',
  propKa: 0.15, propKd: 0.85, propKs: 0.08, propSpecColor: '#ffffff', propShininess: 8, propRoughness: 0.8, propMetalness: 0,
  // Flying pyramid and torus: hovering above the ground, spinning (lit with the prop material).
  flyersOn: false, flyerHeight: 1.2, flyersAnimate: true, flyerSpeed: 45,
  pyramidColor: '#c9a640', torusColor: '#5a8f6b',
  // VSM light-bleeding test: two thin horizontal slabs, a small one low and a big one high above it.
  bleedOn: false, bleedAz: -160, bleedDist: 3.2, bleedLowH: 0.15, bleedHighH: 1.6,
  bleedLowSize: 0.7, bleedHighSize: 1.6, bleedLowYaw: 45, bleedLowColor: '#c45b5b', bleedHighColor: '#5b7cc4',
  // one procedural tree: bark geometry + alpha-masked foliage cards
  treeOn: false, treeAz: -130, treeDist: 2.6, treeScale: 1, treeYaw: 0,
  barkColor: '#6b5440', barkKd: 0.85, barkKs: 0.05, barkShininess: 6, barkRoughness: 0.9,
  leafColor: '#ffffff', leafKa: 0.18, leafKd: 0.9, leafKs: 0.25, leafSpecColor: '#f4ffe0', leafShininess: 24, leafRoughness: 0.5,
  leafAlphaCut: 0.5, leafBend: 0.6,
  // shadows cast by the central model and the props: stencil volumes or a cube shadow map
  shadows: true, shadowTech: 'map', showVolumes: false,
  volumeMode: 'silhouette',   // stencil volumes: 'silhouette' (extrude silhouette edges) | 'triangles' (a prism per triangle)
  showSilhouette: false,      // debug: draw the silhouette edges (as seen from the light) on the casters
  shadowRes: 1024, shadowBias: 0.03, shadowNormalBias: 0.02,
  shadowFilter: 'pcf', shadowPcf: 1, shadowSoftness: 0.015,   // nearest | bilinear | pcf | vsm | evsm
  pcfMode: 'rotated', pcfSigma: 0.5, pcfTaps: 16,   // PCF sampling: grid | gauss | poisson | rotated | dither4 | uniform
  // contact-hardening shadows (PCSS) on top of PCF: light angular radius, blocker search radius / samples
  pcssOn: true, pcssLightSize: 1.5, pcssSearch: 0.25, pcssTaps: 16,
  vsmBlur: 3, vsmMinVariance: 0.00002, vsmBleed: 0.3,
  evsmPos: 40, evsmNeg: 5,   // EVSM warp exponents (clamped to 5.5 with half-float moments)
  shadowProj: 'ortho', lispsmN: 1, psmNear: 0.5,
  shadowFocus: false,   // fit the map to (view frustum ∩ scene bounding box) instead of all casters
  shadowCascades: false, // cascaded shadow maps: one map per slice of the view depth
  cascadeCount: 3, cascadeLambda: 0.75,   // 1-4 slices; split scheme: 0 uniform .. 1 logarithmic
  cascadeFar: 40,       // shadow distance: the cascades split the view frustum from its near plane to here
  showCascades: false,  // debug: tint receivers (and frame the map tiles) by cascade
  shadowSnap: false,    // ortho: stable map: fixed-size window around the frustum (to the shadow distance), moved in whole texels
  showShadowMap: false, shadowMapTile: 220,
  // mirror (stencil reflection)
  mirrorOn: false, mirrorX: -1.3, mirrorZ: -1.3, mirrorYaw: 45, mirrorWidth: 1.4, mirrorHeight: 2.2, mirrorLift: 0,
  mirrorTint: '#e4ebee', mirrorReflect: 0.9, mirrorFrame: 0.06, mirrorFrameColor: '#3a2a1c',
  tileKa: 0.2, tileKd: 0.85, tileKs: 0.6, tileSpecColor: '#ffffff', tileShininess: 90, tileRoughness: 0.15, tileMetalness: 0,
  waterColor: '#1d5a7a', waterKa: 0.25, waterKd: 0.6, waterKs: 1.0, waterSpecColor: '#ffffff', waterShininess: 120, waterRoughness: 0.12, waterMetalness: 0,
  waveHeight: 0.04, bump: 0.6, bumpScale: 2.5, bumpLayers: 4, bumpLacunarity: 2.37, bumpGain: 0.75, bumpSpeed: 0.12, waveLen: 0.9, waveSpeed: 0.5, waveDir: 30, waveSpread: 70, waveCount: 8, waveFalloff: 0.7,
};
const PRESETS = {
  'Gilded': { kd: 0.85, diffuseColor: '#d4a73a', ks: 0.7, specularColor: '#fff4d6', shininess: 40, ka: 0.12, ambientColor: '#ffffff', roughness: 0.35, metalness: 1 },
  'Plastic': { kd: 0.8, diffuseColor: '#c0392b', ks: 0.5, specularColor: '#ffffff', shininess: 64, ka: 0.08, ambientColor: '#ffffff', roughness: 0.3, metalness: 0 },
  'Matte': { kd: 0.9, diffuseColor: '#b8b4ac', ks: 0.05, specularColor: '#ffffff', shininess: 4, ka: 0.15, ambientColor: '#ffffff', roughness: 0.9, metalness: 0 },
  'Polished': { kd: 0.35, diffuseColor: '#8a9bb0', ks: 1.0, specularColor: '#ffffff', shininess: 256, ka: 0.05, ambientColor: '#ffffff', roughness: 0.1, metalness: 1 },
  'Bronze': { kd: 0.7, diffuseColor: '#7a5a2e', ks: 0.6, specularColor: '#e0b27a', shininess: 24, ka: 0.1, ambientColor: '#ffd9a0', roughness: 0.45, metalness: 1 },
  // Metals: diffuse color is also GGX's F0 (measured reflectance, sRGB); the Phong
  // models get a weak diffuse and a strong, tinted specular, as metals have.
  'Gold': GOLD,
  'Copper': COPPER,
  'Platinum': { kd: 0.4, diffuseColor: '#d5d0c8', ks: 1.0, specularColor: '#f4f2ee', shininess: 140, ka: 0.1, ambientColor: '#ffffff', roughness: 0.16, metalness: 1 },
  // Polished white marble: dielectric, white highlight, gray veins.
  'Marble': { material: 'marble', kd: 0.9, diffuseColor: '#eeebe5', ks: 0.45, specularColor: '#ffffff', shininess: 200, ka: 0.15, ambientColor: '#ffffff', roughness: 0.15, metalness: 0,
    veinColor: '#57514a', veinScale: 1.4, veinTurbulence: 2.5, veinSharpness: 10, veinAmount: 0.8 },
};
const P = structuredClone(DEFAULTS);

// Any parameter can be preset from the URL, e.g. ?asset=venus&split=true&shadingModel=nphong
const query = new URLSearchParams(location.search);
for (const [k, v] of query) {
  if (!(k in DEFAULTS)) continue;
  const t = typeof DEFAULTS[k];
  P[k] = t === 'number' ? +v : t === 'boolean' ? v === 'true' || v === '1' : v;
}
if (!(P.asset in ASSETS)) P.asset = DEFAULTS.asset;

// ------------------------------------------------------------------ GL setup
const canvas = document.getElementById('gl');
const gl = canvas.getContext('webgl2', { antialias: true, stencil: true });
const status = document.getElementById('status');
if (!gl) { status.textContent = 'WebGL2 is not available in this browser.'; throw new Error('no webgl2'); }

function program(vs, fs) {
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}
const meshProg = program(meshVS, meshFS);
const lightProg = program(lightVS, lightFS);
const lightVAO = gl.createVertexArray();
const waterProg = program(waterVS, waterFS);
const mirrorProg = program(mirrorVS, mirrorFS);
const shadowProg = program(shadowVS, shadowFS);
const shadowDepthProg = program(shadowDepthVS, shadowDepthFS);
const shadowViewProg = program(skyVS, shadowViewFS);
const vsmDepthProg = program(shadowDepthVS, vsmDepthFS);
const vsmBlurProg = program(skyVS, vsmBlurFS);
const leafProg = program(leafVS, leafFS);
const leafDepthProg = program(leafDepthVS, leafDepthFS);
const skyProg = program(skyVS, skyFS);
const skyBakeProg = program(skyVS, skyBakeFS);
const irradianceProg = program(skyVS, irradianceFS);
const cubeFaceProg = program(skyVS, cubeFaceFS);

// ------------------------------------------------------------------ sky irradiance cubemaps
// radiance: the sky (linear, HDR) with mips for the convolution; irradiance: E(N)/pi.
// Rebuilt only when something the sky depends on changes. Half-float targets need
// EXT_color_buffer_float; without it, 8-bit (the bright aureole clips at 1).
const hdr = !!gl.getExtension('EXT_color_buffer_float');
const env = (() => {
  const cube = (size, levels) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, levels, hdr ? gl.RGBA16F : gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_CUBE_MAP, w, gl.CLAMP_TO_EDGE);
    return t;
  };
  const size = 64, irrSize = 32;
  return { size, irrSize, radiance: cube(size, Math.log2(size) + 1), irradiance: cube(irrSize, 1), fbo: gl.createFramebuffer(), key: '' };
})();
const IRR_UNIT = 1; // texture unit the lit programs read the irradiance cubemap from
const CUBE_VIEW_UNIT = 2; // texture unit for the cubemap overlay
const SHADOW_UNIT = 3;    // shadow map, comparing sampler (lit programs)
const SHADOW_VIEW_UNIT = 4; // same texture, plain sampler (debug overlay)
const VSM_UNIT = 5;       // VSM moments (lit programs, debug overlay)
const VSM_BLUR_UNIT = 6;  // blur source while blurring
const LEAF_UNIT = 7;      // foliage texture

// ------------------------------------------------------------------ directional shadow map
// The light is directional, so the shadow map is one orthographic depth map looking
// along the light, fitted around a sphere that holds every caster. Sampler objects
// read the same depth texture: hardware depth compare with nearest or linear filtering
// (linear = 2x2 PCF per lookup) for lighting, raw depth for the debug view.
// VSM / EVSM instead render depth moments into a float RGBA texture (needs EXT_color_buffer_float;
// RGBA32F when float textures are filterable, else RGBA16F), blurred separably. VSM uses
// two channels, EVSM all four (moments of the positive and the negative exponential warp).
const shadowMap = (() => {
  const sampler = (compare) => {
    const s = gl.createSampler();
    const f = compare ? gl.LINEAR : gl.NEAREST;
    gl.samplerParameteri(s, gl.TEXTURE_MIN_FILTER, f);
    gl.samplerParameteri(s, gl.TEXTURE_MAG_FILTER, f);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.samplerParameteri(s, w, gl.CLAMP_TO_EDGE);
    if (compare) {
      gl.samplerParameteri(s, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.samplerParameteri(s, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    }
    return s;
  };
  const cmpLinear = sampler(true), cmpNearest = sampler(true);
  gl.samplerParameteri(cmpNearest, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.samplerParameteri(cmpNearest, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindSampler(SHADOW_UNIT, cmpLinear);
  gl.bindSampler(SHADOW_VIEW_UNIT, sampler(false));
  const vsmFormat = gl.getExtension('OES_texture_float_linear') ? gl.RGBA32F : gl.RGBA16F;
  return { tex: null, size: 0, layers: 0, fbo: gl.createFramebuffer(), key: '', mats: new Float32Array(64), invMats: new Float32Array(64), splits: [0, 0, 0, 0], count: 1, cascades: [], depthPlane: [0, 0, 0, 0], mode: '', cmpLinear, cmpNearest,
    vsmOk: hdr, vsmFormat, vsm: [null, null], vsmDepth: gl.createRenderbuffer() };
})();

// (Re)allocates the depth texture array (one layer per cascade) when the resolution or the
// cascade count changes; texStorage is immutable.
function shadowTexture(size, layers) {
  if (shadowMap.size === size && shadowMap.layers === layers) return;
  if (shadowMap.tex) gl.deleteTexture(shadowMap.tex);
  const A = gl.TEXTURE_2D_ARRAY;
  const t = gl.createTexture();
  gl.bindTexture(A, t);
  gl.texStorage3D(A, 1, gl.DEPTH_COMPONENT24, size, size, layers);
  for (const unit of [SHADOW_UNIT, SHADOW_VIEW_UNIT]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(A, t); }
  gl.activeTexture(gl.TEXTURE0);
  // VSM: two moment texture arrays (blur ping-pong) and a depth buffer for the moments pass.
  shadowMap.vsm = shadowMap.vsm.map((old, i) => {
    if (old) gl.deleteTexture(old);
    const v = gl.createTexture();
    gl.bindTexture(A, v);
    gl.texStorage3D(A, 1, shadowMap.vsmFormat, size, size, layers);
    gl.texParameteri(A, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(A, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(A, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(A, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (i === 0) { gl.activeTexture(gl.TEXTURE0 + VSM_UNIT); gl.bindTexture(A, v); gl.activeTexture(gl.TEXTURE0); }
    return v;
  });
  gl.bindTexture(A, null);
  gl.bindRenderbuffer(gl.RENDERBUFFER, shadowMap.vsmDepth);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, size, size);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  Object.assign(shadowMap, { tex: t, size, layers, key: '' });
}
shadowTexture(1, 1);   // something valid is always bound to the shadow units

// Moment-based filters (VSM, EVSM) render moments instead of depth; without float render
// targets they fall back to PCF.
const momentsOn = () => (P.shadowFilter === 'vsm' || P.shadowFilter === 'evsm') && shadowMap.vsmOk;
const evsmOn = () => P.shadowFilter === 'evsm' && shadowMap.vsmOk;
// EVSM exponents, clamped so exp(2c) (the second moment) fits the moment format:
// 32-bit floats overflow near e^88, half floats at 65504 ≈ e^11.
function evsmExponents() {
  const max = shadowMap.vsmFormat === gl.RGBA32F ? 42 : 5.5;
  return [Math.min(P.evsmPos, max), Math.min(P.evsmNeg, max)];
}

// casters: [[{ vao, count }, modelMatrix, boundingSphere [cx, cy, cz, r]], ...];
// cutouts: the same, drawn alpha-tested with the foliage texture.
// Re-rendered only when key changes.
// ---- shadow map projections. Each returns { vp, mode }: vp = world -> shadow clip space.
// R: caster bounding sphere around the origin. cam: { eye, fwd, right, up, tanX, tanY, near }
// of the real camera (or of a cascade's slice). body: { V, casterPts, box } (see renderShadowMap).
const anyUp = (d) => (Math.abs(d[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0]);

// ---- focusing: convex polyhedra as linear constraints h(p) = a·p + c <= 0 (with corners
// for boxes / frusta); see polyVertices() and renderShadowMap's body B.
function boxPoly(min, max) {
  const corners = [];
  for (let i = 0; i < 8; i++) corners.push([i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);
  const planes = [];
  for (let k = 0; k < 3; k++) {
    const e = [0, 0, 0]; e[k] = 1;
    planes.push([e, -max[k]], [e.map((v) => -v), min[k]]);
  }
  return { corners, planes };
}
function frustumPoly(cam, far) {
  const { eye, fwd, right, up, tanX, tanY, near } = cam;
  const corners = [];
  for (let i = 0; i < 8; i++) {
    const d = i & 4 ? far : near, sx = i & 1 ? 1 : -1, sy = i & 2 ? 1 : -1;
    corners.push(eye.map((v, k) => v + fwd[k] * d + right[k] * sx * d * tanX + up[k] * sy * d * tanY));
  }
  // h(p) = a·(p - eye) + c0 <= 0, rewritten as a·p + (c0 - a·eye).
  const lin = (a, c0 = 0) => [a, c0 - M.dot(a, eye)];
  const comb = (u, s, f) => u.map((v, k) => v * s - f[k]);     // s·u - f (side planes)
  const planes = [lin(fwd.map((v) => -v), near), lin(fwd, -far),
    lin(comb(right, 1, fwd.map((v) => v * tanX))), lin(comb(right, -1, fwd.map((v) => v * tanX))),
    lin(comb(up, 1, fwd.map((v) => v * tanY))), lin(comb(up, -1, fwd.map((v) => v * tanY)))];
  return { corners, planes };
}

// Orthographic: fitted around the casters' sphere, looking along the light. Focused: xy
// fitted to V; depth from the scene box's side nearest the light (casters outside the
// view still cast into V) down to V.
function orthoShadow(dir, R, focus) {
  const view = M.lookAt(dir.map((v) => v * 2 * R), [0, 0, 0], anyUp(dir));
  let x0 = -R, x1 = R, y0 = -R, y1 = R, near = R, far = 3 * R;
  if (focus) {
    const v = focus.V.map((p) => M.transformPoint(view, ...p)), b = focus.box.map((p) => M.transformPoint(view, ...p));
    const xs = v.map((p) => p[0]), ys = v.map((p) => p[1]);
    [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    near = Math.min(...b.map((p) => -p[2]), ...v.map((p) => -p[2])) - 0.01; far = Math.max(...v.map((p) => -p[2])) + 0.01;
    // A tight fit leaves no room at V's rim for what the lookups reach beyond the receiver:
    // the biases, the PCF kernel and the VSM blur (and bilinear's extra texel). Pad by those.
    const pcf = P.shadowFilter === 'pcf' ? Math.max(P.shadowSoftness, P.pcssOn ? P.pcssSearch * 1.25 : 0) : 0, texels = 2 + (momentsOn() ? P.vsmBlur : 0);
    const pad = P.shadowBias + P.shadowNormalBias + pcf + (Math.max(x1 - x0, y1 - y0) * texels) / P.shadowRes;
    x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
  }
  const mode = 'Orthographic';
  return { vp: M.multiply(M.ortho(x0, x1, y0, y1, near, far), view), mode };
}

// Stable cascade (ortho + snapping): the window is fitted to the bounding sphere of the
// frustum slice [n, f], not to the slice's intersection with the scene. A sphere's extent
// is the same in every direction, and its radius depends only on n, f and the field of
// view, so the window size, and with it the texel size, is the same for any camera
// position and orientation. Only the window's position follows the camera, and it moves in
// whole texels (corner floored to the texel grid of the light space, whose axes depend only
// on the light direction), so shadow edges never crawl.
// Sphere: corners at view depth z lie sqrt(k)·z off the axis, k = tanX² + tanY². The
// center c on the axis is equidistant from the near and far corners:
// c = (n + f)(1 + k) / 2, clamped to f (wide views: then the far corners alone bound it).
function stableOrthoShadow(dir, cam, f, box) {
  const n = cam.near, k = cam.tanX * cam.tanX + cam.tanY * cam.tanY;
  const c = Math.min(f, ((n + f) * (1 + k)) / 2);
  const radius = Math.sqrt((f - c) * (f - c) + f * f * k);
  const center = cam.eye.map((v, i) => v + cam.fwd[i] * c);
  const view = M.lookAt(dir, [0, 0, 0], anyUp(dir));   // through the origin: axes from the light only
  // Room for what the lookups reach beyond a receiver (biases, PCF width, filter / blur
  // texels): constant for given settings, so it keeps the size constant too.
  const res = P.shadowRes, extra = (2 + (momentsOn() ? P.vsmBlur : 0)) * 2;
  const pad = P.shadowBias + P.shadowNormalBias + (P.shadowFilter === 'pcf' ? Math.max(P.shadowSoftness, P.pcssOn ? P.pcssSearch * 1.25 : 0) : 0);
  const size = ((2 * (radius + pad)) * res) / (res - extra), texel = size / res;
  const q = M.transformPoint(view, ...center);
  const x0 = Math.floor((q[0] - size / 2) / texel) * texel, y0 = Math.floor((q[1] - size / 2) / texel) * texel;
  // Depth: from the scene box's side nearest the light (casters outside the slice still
  // cast into it) to the far side of the sphere. Depth doesn't change the texel footprint.
  const zb = box.map((p) => -M.transformPoint(view, ...p)[2]);
  const near = Math.min(...zb, -q[2] - radius) - 0.01, far = Math.max(-q[2] + radius, near + 0.02) + 0.01;
  return { vp: M.multiply(M.ortho(x0, x0 + size, y0, y0 + size, near, far), view), mode: 'Orthographic · stable', texel };
}

// Vertices of a convex polyhedron given as half-spaces a·p + c <= 0: every triple of planes
// meeting in a point that satisfies all the others. Brute force (a few hundred triples).
function polyVertices(planes, scale) {
  const out = [], eps = 1e-6 * scale;
  for (let i = 0; i < planes.length; i++)
    for (let j = i + 1; j < planes.length; j++) {
      const ij = M.cross(planes[i][0], planes[j][0]);
      for (let k = j + 1; k < planes.length; k++) {
        const [a, ca] = planes[i], [b, cb] = planes[j], [c, cc] = planes[k];
        const det = M.dot(a, M.cross(b, c));
        if (Math.abs(det) < 1e-9) continue;
        // p = -(ca (b×c) + cb (c×a) + cc (a×b)) / det
        const bc = M.cross(b, c), ca_ = M.cross(c, a);
        const q = [0, 1, 2].map((t) => -(ca * bc[t] + cb * ca_[t] + cc * ij[t]) / det);
        if (planes.every(([n, d]) => M.dot(n, q) + d <= eps)) out.push(q);
      }
    }
  return out;
}

// LiSPSM (Wimmer, Scherzer & Purgathofer 2004). Light space: z toward the light, y = the
// view direction projected perpendicular to it. A perspective along y (perpendicular to
// the light, so light rays stay parallel and the light stays directional) gives texels
// near the viewer more resolution. The perspective frustum is fitted to the convex body B
// (body.V: the receivers that matter, see renderShadowMap); its projection center lies
// n before B along -y, with n_opt = (z_n + sqrt(z_n z_f)) / sin(gamma), z_n / z_f = B's
// nearest / farthest view depth, gamma = angle between view and light.
function lispsmShadow(dir, R, cam, body) {
  const cosG = M.dot(cam.fwd, dir), sinG = Math.sqrt(Math.max(0, 1 - cosG * cosG));
  if (sinG < 0.02) return { ...orthoShadow(dir, R, body), mode: 'LiSPSM → ortho (view ∥ light)' };
  const y = M.normalize(M.sub(cam.fwd, dir.map((v) => v * cosG))), z = dir, x = M.cross(y, z);
  const Lv = M.basis(x, y, z);
  const ls = (p) => [M.dot(x, p), M.dot(y, p), M.dot(z, p)];
  const V = body.V.map(ls), K = body.casterPts.map(ls);
  const depth = body.V.map((p) => M.dot(M.sub(p, cam.eye), cam.fwd));
  const ymin = Math.min(...V.map((p) => p[1])), ymax = Math.max(...V.map((p) => p[1]));
  const zn = Math.max(cam.near, Math.min(...depth)), zf = Math.max(zn + 0.01, Math.max(...depth));
  const n = (P.lispsmN * (zn + Math.sqrt(zn * zf))) / sinG, f = n + Math.max(ymax - ymin, 1e-3);
  const E = ls(cam.eye), C = [E[0], ymin - n, E[2]];    // projection center
  // Perspective along y: (X, Y, Z) -> (X, aY + b, Z, Y), near n -> -1, far f -> +1.
  const a = (f + n) / (f - n), b = (-2 * f * n) / (f - n);
  const Mp = new Float32Array([1, 0, 0, 0, 0, a, 0, 1, 0, 0, 1, 0, 0, b, 0, 0]);
  const W = M.multiply(Mp, M.multiply(M.translation(-C[0], -C[1], -C[2]), Lv));
  // Fit x' = X/Y over B's vertices (a perspective keeps B convex, so they hold the extremes;
  // the bounding rectangle would be far too wide at the near end), and z' = Z/Y over B and
  // its casters (closer to the light = larger z -> mapped to -1).
  const xs = V.map((p) => (p[0] - C[0]) / (p[1] - C[1]));
  const zs = [...V, ...K].map((p) => (p[2] - C[2]) / (p[1] - C[1]));
  const xl = Math.min(...xs), xr = Math.max(...xs), z0 = Math.min(...zs) - 1e-4, z1 = Math.max(...zs) + 1e-4;
  const F = new Float32Array([2 / (xr - xl), 0, 0, 0, 0, 1, 0, 0, 0, 0, -2 / (z1 - z0), 0,
    -(xr + xl) / (xr - xl), 0, (z1 + z0) / (z1 - z0), 1]);
  return { vp: M.multiply(F, W), mode: `LiSPSM (n = ${n.toFixed(2)}, γ = ${((Math.acos(cosG) * 180) / Math.PI).toFixed(0)}°)` };
}

// PSM (Stamminger & Drettakis 2002). Render the shadow map in the post-perspective space
// (NDC) of the camera, where the directional light becomes a point light (or stays
// directional). The camera is a virtual one, pulled back so every relevant caster
// (body.casterPts: what lies between the receivers B and the light) is in front of its
// near plane, at least "PSM near" × B's radius away (a larger near = a weaker warp). Light
// behind the viewer (w < 0): the light point lies "beyond infinity", occluders are
// *farther* from it than receivers, so the depth order flips.
function psmShadow(dir, R, cam, body) {
  const { fwd } = cam;
  const pts = [...body.V, ...body.casterPts];
  const cen = [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
  const Rb = Math.max(...pts.map((p) => Math.hypot(...M.sub(p, cen))), 0.01);
  const s0 = Math.min(...pts.map((p) => M.dot(M.sub(p, cam.eye), fwd)));   // nearest relevant point
  const nearV = Math.max(s0, P.psmNear * Rb, 0.01);
  const eyeV = cam.eye.map((v, k) => v - fwd[k] * Math.max(0, nearV - s0));
  const farV = Math.max(...pts.map((p) => M.dot(M.sub(p, eyeV), fwd))) * 1.01 + 0.01;
  const VPv = M.multiply(M.perspective(2 * Math.atan(cam.tanY), cam.tanX / cam.tanY, nearV * 0.99, farV),
    M.lookAt(eyeV, eyeV.map((v, k) => v + fwd[k]), [0, 1, 0]));
  const ndc = (p) => { const q = M.transformVec4(VPv, [...p, 1]); return [q[0] / q[3], q[1] / q[3], q[2] / q[3]]; };
  const recv = body.V.map(ndc), all = [...recv, ...body.casterPts.map(ndc)];
  const Lh = M.transformVec4(VPv, [...dir, 0]);
  const lenXYZ = Math.hypot(Lh[0], Lh[1], Lh[2]);
  let view, proj, mode;
  if (Math.abs(Lh[3]) < 1e-4 * lenXYZ) {
    // Light parallel to the image plane: still directional in NDC -> orthographic there.
    const d = M.normalize(Lh);
    view = M.lookAt(d.map((v) => v * 10), [0, 0, 0], anyUp(d));
    const vc = recv.map((p) => M.transformPoint(view, ...p)), va = all.map((p) => M.transformPoint(view, ...p));
    const xs = vc.map((p) => p[0]), ys = vc.map((p) => p[1]);
    proj = M.ortho(Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys),
      Math.min(...va.map((p) => -p[2])) - 0.01, Math.max(...va.map((p) => -p[2])) + 0.01);
    mode = 'PSM (light at infinity in NDC)';
  } else {
    const Lp = [Lh[0] / Lh[3], Lh[1] / Lh[3], Lh[2] / Lh[3]], inverted = Lh[3] < 0;
    const c = [0, 1, 2].map((k) => all.reduce((s, p) => s + p[k], 0) / all.length);
    view = M.lookAt(Lp, c, anyUp(M.normalize(M.sub(c, Lp))));
    const va = all.map((p) => M.transformPoint(view, ...p)), dz = va.map((p) => -p[2]);
    const span = Math.max(...dz);
    // The light point must see every relevant point in front of it, within < 180°.
    if (Math.min(...dz) < 0.02 * span) return { ...orthoShadow(dir, R, body), mode: 'PSM → ortho (light point inside the body)' };
    const vc = recv.map((p) => M.transformPoint(view, ...p));
    const near = Math.min(...dz) * 0.99, far = span * 1.01;
    // Off-axis frustum around the receivers as seen from the light point (casters lie on the
    // light rays through them, so they're inside too).
    const xs = vc.map((p) => p[0] / -p[2]), ys = vc.map((p) => p[1] / -p[2]);
    proj = M.frustum(Math.min(...xs) * near, Math.max(...xs) * near, Math.min(...ys) * near, Math.max(...ys) * near, near, far);
    if (inverted) proj = M.multiply(M.scaling(1, 1, -1), proj);   // keep the farthest surface
    mode = inverted ? 'PSM (light behind viewer: inverted depth)' : 'PSM (light in front of viewer)';
  }
  return { vp: M.multiply(proj, M.multiply(view, VPv)), mode };
}

// Cascaded shadow maps: split the visible depth range [dn, df] (view frustum ∩ scene box,
// so no slice is wasted on empty space) into n slices with the "practical" scheme
// (Zhang et al. 2006): a blend, by lambda, of uniform and logarithmic splits,
//   s_i = lambda * dn (df/dn)^(i/n) + (1 - lambda) * (dn + (df - dn) i / n).
// Each slice gets its own layer, fitted with the chosen projection to (slice ∩ scene box).
function cascadeSplits(dn, df, n, lambda) {
  const s = [];
  for (let i = 1; i <= n; i++) s.push(lambda * dn * Math.pow(df / dn, i / n) + (1 - lambda) * (dn + ((df - dn) * i) / n));
  return s;
}

function renderShadowMap(dir, casters, cutouts, key, cam, groundSize, groundY) {
  const n = P.shadowCascades ? Math.max(1, Math.min(4, Math.round(P.cascadeCount))) : 1;
  shadowTexture(P.shadowRes, n);
  if (key === shadowMap.key) return;
  shadowMap.key = key;
  // Bounding sphere of all casters around the origin; receivers also include the ground.
  let R = 0.1;
  for (const [, , b] of [...casters, ...cutouts]) R = Math.max(R, Math.hypot(b[0], b[1], b[2]) + b[3]);
  // Scene box: every caster's bounding sphere, plus the ground rectangle (if shown).
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const [, , b] of [...casters, ...cutouts]) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b[k] - b[3]); max[k] = Math.max(max[k], b[k] + b[3]); }
  if (P.waterOn) {
    const gh = P.ground === 'water' ? P.waveHeight : 0.001;
    for (const [k, lo, hi] of [[0, -groundSize, groundSize], [1, groundY - gh, groundY + gh], [2, -groundSize, groundSize]]) { min[k] = Math.min(min[k], lo); max[k] = Math.max(max[k], hi); }
  }
  const scene = boxPoly(min, max);
  // Receivers that matter: the convex body B = view frustum ∩ scene box ∩ the casters'
  // footprint along the light (a receiver outside it has no caster between it and the
  // light, so it can't be shadowed; the prism is bounded by the casters' spheres in light
  // space). Relevant casters lie between B and the light: B swept toward the light until
  // it leaves the scene box (casterPts). Both are point sets whose convex hull is the volume.
  const lx = M.normalize(M.cross(anyUp(dir), dir)), ly = M.cross(dir, lx);
  const fp = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [, , b] of [...casters, ...cutouts]) {
    const u = M.dot(lx, b), v = M.dot(ly, b);
    fp[0] = Math.min(fp[0], u - b[3]); fp[1] = Math.max(fp[1], u + b[3]); fp[2] = Math.min(fp[2], v - b[3]); fp[3] = Math.max(fp[3], v + b[3]);
  }
  const prism = [[lx, -fp[1]], [lx.map((v) => -v), fp[0]], [ly, -fp[3]], [ly.map((v) => -v), fp[2]]];
  const sceneScale = Math.max(...scene.corners.map((p) => Math.hypot(...p)), 1);
  const exitT = (p) => Math.min(...[0, 1, 2].map((k) => (dir[k] > 1e-9 ? (max[k] - p[k]) / dir[k] : dir[k] < -1e-9 ? (min[k] - p[k]) / dir[k] : Infinity)));
  const bodyOf = (c, far) => {
    const V = polyVertices([...frustumPoly(c, far).planes, ...scene.planes, ...prism], sceneScale);
    if (V.length < 4) return null;
    return { V, box: scene.corners, casterPts: V.map((p) => { const t = Math.max(0, exitT(p)); return p.map((v, k) => v + dir[k] * t); }) };
  };
  const fit = (c, body) => {
    if (P.shadowProj === 'ortho') return orthoShadow(dir, R, body);
    if (!body) return { ...orthoShadow(dir, R), mode: 'ortho (no shadowed receivers in view)' };
    return P.shadowProj === 'lispsm' ? lispsmShadow(dir, R, c, body) : psmShadow(dir, R, c, body);
  };
  const toTex = (vp) => M.multiply(M.multiply(M.translation(0.5, 0.5, 0.5), M.scaling(0.5, 0.5, 0.5)), vp);

  // cascades: [{ vp (or null = nothing visible in the slice), lo, hi }]
  const cascades = [];
  let note = '';
  if (n === 1 && P.shadowProj === 'ortho' && P.shadowSnap) {
    // Stable single map: the same fit as a stable cascade, over the whole frustum from the
    // near plane to the shadow distance (one slice).
    const c = stableOrthoShadow(dir, cam, Math.max(cam.near * 1.01, P.cascadeFar), scene.corners);
    cascades.push({ ...c, lo: 0, hi: Infinity });
    shadowMap.mode = `${c.mode} · texel ${c.texel.toFixed(4)}`;
  } else if (n === 1) {
    // The warps always fit to B; ortho only when focused (else: around all casters).
    const warp = P.shadowProj !== 'ortho';
    const body = warp || P.shadowFocus ? bodyOf(cam, 400) : null;
    if (P.shadowFocus && !warp) note = body ? ` · focused (${body.V.length} pts)` : ' · focus: nothing shadowable in view';
    const { vp, mode } = fit(cam, body);
    cascades.push({ vp, mode, lo: 0, hi: Infinity });
    shadowMap.mode = mode + note;
  } else {
    // Split the view frustum itself, from the near plane to the shadow distance: the splits
    // depend only on the camera's projection, never on its pose or on the scene.
    const dn = cam.near, df = Math.max(dn * 1.01, P.cascadeFar);
    const splits = cascadeSplits(dn, df, n, P.cascadeLambda);
    const stable = P.shadowProj === 'ortho' && P.shadowSnap;
    for (let i = 0; i < n; i++) {
      const lo = i ? splits[i - 1] : dn, hi = splits[i];
      // The slice as a camera: the same view, near/far moved to the split distances.
      const slice = { ...cam, near: lo };
      if (stable) {
        cascades.push({ ...stableOrthoShadow(dir, slice, hi, scene.corners), lo, hi });
        continue;
      }
      const body = bodyOf(slice, hi);
      if (!body) { cascades.push({ vp: null, mode: 'empty', lo, hi }); continue; }
      const { vp, mode } = fit(slice, body);
      cascades.push({ vp, mode, lo, hi });
    }
    const modes = [...new Set(cascades.map((c) => c.mode.replace(/ ·.*$/, '')).filter(Boolean))];
    const texels = stable ? ` · texels ${cascades.map((c) => c.texel.toFixed(4)).join(' / ')}` : '';
    shadowMap.mode = `${n} cascades, splits ${[dn, ...splits].map((d) => d.toFixed(2)).join(' / ')} · ${modes.join(' | ')}${texels}`;
  }
  // world -> [0,1]^3 (after the divide by w) for the lookups. An empty cascade gets a zero
  // matrix: w = 0, so the lookup reports "outside the map" = lit (nothing to receive there).
  shadowMap.mats = new Float32Array(64);
  shadowMap.invMats = new Float32Array(64);
  cascades.forEach((c, i) => {
    if (!c.vp) return;
    const m = toTex(c.vp);
    shadowMap.mats.set(m, i * 16);
    shadowMap.invMats.set(M.invert(m), i * 16);   // PCSS: shadow-map (uv, depth) -> world
  });
  shadowMap.splits = [0, 1, 2, 3].map((i) => (i < n - 1 ? cascades[i].hi : 1e9));
  shadowMap.count = n;
  shadowMap.cascades = cascades;
  // Linear depth along the light for VSM: 0 at the casters' sphere toward the light, 1 away.
  shadowMap.depthPlane = [...dir.map((v) => -v / (2 * R)), 0.5];
  const vsm = momentsOn(), evsm = evsmOn(), ex = evsmExponents();
  const { fbo, size } = shadowMap;
  const prog = vsm ? vsmDepthProg : shadowDepthProg;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.viewport(0, 0, size, size);
  if (vsm) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, shadowMap.vsmDepth);
  else gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, null, 0, 0);
  cascades.forEach(({ vp }, layer) => {
    if (vsm) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, shadowMap.vsm[0], 0, layer);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, shadowMap.vsmDepth);
      // Nothing there = farthest depth (z = 1), as moments.
      if (evsm) gl.clearColor(Math.exp(ex[0]), Math.exp(2 * ex[0]), -Math.exp(-ex[1]), Math.exp(-2 * ex[1]));
      else gl.clearColor(1, 1, 0, 1);
    } else {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, shadowMap.tex, 0, layer);
    }
    gl.clear(gl.DEPTH_BUFFER_BIT | (vsm ? gl.COLOR_BUFFER_BIT : 0));
    if (!vp) return;
    gl.useProgram(prog.p);
    gl.uniformMatrix4fv(prog.u.uViewProj, false, vp);
    gl.uniform4fv(prog.u.uShadowDepthPlane, shadowMap.depthPlane);
    if (vsm) { gl.uniform1i(prog.u.uEvsm, evsm); gl.uniform2fv(prog.u.uEvsmExp, ex); }
    for (const [geo, m] of casters) {
      gl.uniformMatrix4fv(prog.u.uModel, false, m);
      gl.bindVertexArray(geo.vao);
      gl.drawElements(gl.TRIANGLES, geo.count, gl.UNSIGNED_INT, 0);
    }
    if (cutouts.length) {
      gl.useProgram(leafDepthProg.p);
      gl.uniformMatrix4fv(leafDepthProg.u.uViewProj, false, vp);
      gl.uniform4fv(leafDepthProg.u.uShadowDepthPlane, shadowMap.depthPlane);
      gl.uniform1i(leafDepthProg.u.uEvsm, evsm);
      gl.uniform2fv(leafDepthProg.u.uEvsmExp, ex);
      gl.uniform1i(leafDepthProg.u.uLeafTex, LEAF_UNIT);
      gl.uniform1f(leafDepthProg.u.uAlphaCut, P.leafAlphaCut);
      for (const [geo, m] of cutouts) {
        gl.uniformMatrix4fv(leafDepthProg.u.uModel, false, m);
        gl.bindVertexArray(geo.vao);
        gl.drawElements(gl.TRIANGLES, geo.count, gl.UNSIGNED_INT, 0);
      }
    }
    if (vsm && P.vsmBlur > 0) {
      // Separable Gaussian within this layer: moments 0 -> 1 horizontally, 1 -> 0 vertically.
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(vsmBlurProg.p);
      gl.uniform1i(vsmBlurProg.u.uSrc, VSM_BLUR_UNIT);
      gl.uniform1i(vsmBlurProg.u.uRadius, P.vsmBlur);
      gl.uniform1i(vsmBlurProg.u.uLayer, layer);
      gl.bindVertexArray(lightVAO);
      gl.activeTexture(gl.TEXTURE0 + VSM_BLUR_UNIT);
      for (const [src, dst, step] of [[0, 1, [1 / size, 0]], [1, 0, [0, 1 / size]]]) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, shadowMap.vsm[dst], 0, layer);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, shadowMap.vsm[src]);
        gl.uniform2fv(vsmBlurProg.u.uStep, step);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.DEPTH_TEST);
    }
  });
  if (!vsm) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, null, 0, 0);
  gl.bindVertexArray(null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

// Debug overlay: the shadow map (one square per cascade, left to right) in the top-left
// corner. With "Show cascades" each square gets a frame in its cascade's tint.
function drawShadowMapView(dpr, h) {
  const size = Math.round(P.shadowMapTile * dpr), x0 = Math.round(12 * dpr), top = h - Math.round(36 * dpr);
  const gap = Math.round(6 * dpr), frame = Math.max(2, Math.round(3 * dpr));
  gl.disable(gl.DEPTH_TEST);
  gl.bindVertexArray(lightVAO);
  for (let i = 0; i < shadowMap.count; i++) {
    const x = x0 + i * (size + gap);
    if (P.showCascades && shadowMap.count > 1) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(x - frame, top - size - frame, size + 2 * frame, size + 2 * frame);
      const k = CASCADE_COLORS[i];
      gl.clearColor(k[0], k[1], k[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.SCISSOR_TEST);
    }
    gl.useProgram(shadowViewProg.p);
    gl.uniform1i(shadowViewProg.u.uDepthTex, SHADOW_VIEW_UNIT);
    gl.uniform1i(shadowViewProg.u.uVsmTex, VSM_UNIT);
    gl.uniform1i(shadowViewProg.u.uVsm, momentsOn());
    gl.uniform1f(shadowViewProg.u.uEvsmPos, evsmOn() ? evsmExponents()[0] : 0);
    gl.uniform1i(shadowViewProg.u.uLayer, i);
    gl.viewport(x, top - size, size, size);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  gl.bindVertexArray(null);
  gl.enable(gl.DEPTH_TEST);
}
// Same order as cascadeTint() in the shaders.
const CASCADE_COLORS = [[1, 0.35, 0.35], [0.35, 1, 0.35], [0.4, 0.55, 1], [1, 0.95, 0.3]];

// Cross layout cell (column, row from the top) of each face, GL face order +X -X +Y -Y +Z -Z.
const CROSS = [[2, 1], [0, 1], [1, 0], [1, 2], [1, 1], [3, 1]];
const FACE_NAMES = ['+X', '−X', '+Y', '−Y', '+Z', '−Z'];
const faceLabels = () => FACE_NAMES.map((n) => {
  const el = Object.assign(document.createElement('div'), { className: 'cube-label', textContent: n });
  document.body.append(el);
  return el;
});
const cubeLabels = faceLabels();

// Draws the selected cubemap as a horizontal cross in the bottom-left corner.
function drawCubeView(dpr) {
  const show = P.cubeView !== 'off';
  const tile = Math.round(P.cubeTile * dpr), x0 = Math.round(12 * dpr), y0 = Math.round(40 * dpr);
  cubeLabels.forEach((el, f) => {
    el.style.display = show ? 'block' : 'none';
    if (!show) return;
    el.style.left = `${(x0 + CROSS[f][0] * tile) / dpr + 3}px`;
    el.style.bottom = `${(y0 + (3 - CROSS[f][1]) * tile) / dpr - 16}px`;
  });
  if (!show) return;
  const { u } = cubeFaceProg;
  gl.useProgram(cubeFaceProg.p);
  gl.activeTexture(gl.TEXTURE0 + CUBE_VIEW_UNIT);
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, P.cubeView === 'radiance' ? env.radiance : env.irradiance);
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform1i(u.uCube, CUBE_VIEW_UNIT);
  gl.uniform1f(u.uCubeExposure, P.cubeExposure);
  gl.uniform1i(u.uGamma, P.gamma);
  gl.disable(gl.DEPTH_TEST);
  gl.bindVertexArray(lightVAO);
  for (let f = 0; f < 6; f++) {
    gl.viewport(x0 + CROSS[f][0] * tile, y0 + (2 - CROSS[f][1]) * tile, tile, tile);
    gl.uniform1i(u.uFace, f);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  gl.bindVertexArray(null);
  gl.enable(gl.DEPTH_TEST);
}

function updateEnvironment(sun) {
  const key = [...sun.map((v) => v.toFixed(4)), P.skyZenith, P.skyHorizon, P.skyExposure, P.skyGround, P.gamma].join();
  if (key === env.key) return;
  env.key = key;
  gl.bindFramebuffer(gl.FRAMEBUFFER, env.fbo);
  gl.disable(gl.DEPTH_TEST);
  gl.bindVertexArray(lightVAO);
  const faces = (prog, tex, size) => {
    gl.viewport(0, 0, size, size);
    for (let f = 0; f < 6; f++) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, tex, 0);
      gl.uniform1i(prog.u.uFace, f);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  };
  const skyUniforms = (u) => {
    gl.uniform3fv(u.uSunDir, sun);
    gl.uniform3fv(u.uZenith, col(P.skyZenith));
    gl.uniform3fv(u.uHorizon, col(P.skyHorizon));
    gl.uniform1f(u.uExposure, P.skyExposure);
  };
  // 1. Sky radiance, then mips so the convolution can read pre-averaged texels.
  gl.useProgram(skyBakeProg.p);
  skyUniforms(skyBakeProg.u);
  gl.uniform3fv(skyBakeProg.u.uGround, col(P.skyGround));
  faces(skyBakeProg, env.radiance, env.size);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, env.radiance);
  gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
  // 2. Cosine convolution into the irradiance map.
  gl.useProgram(irradianceProg.p);
  gl.uniform1i(irradianceProg.u.uRadiance, 0);
  gl.uniform1f(irradianceProg.u.uRadianceSize, env.size);
  faces(irradianceProg, env.irradiance, env.irrSize);

  gl.bindVertexArray(null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.enable(gl.DEPTH_TEST);
  gl.activeTexture(gl.TEXTURE0 + IRR_UNIT);
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, env.irradiance);
  gl.activeTexture(gl.TEXTURE0);
}

// Mirror quads (glass + frame), rebuilt every frame as 4-vertex triangle strips.
const mirrorQuad = (() => {
  const vao = gl.createVertexArray(), buf = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, 4 * 3 * 4, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return { vao, buf };
})();
function drawQuad(viewProj, center, t, halfW, halfH, color) {
  const v = [];
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]])
    v.push(center[0] + t[0] * a * halfW, center[1] + b * halfH, center[2] + t[2] * a * halfW);
  gl.useProgram(mirrorProg.p);
  gl.uniformMatrix4fv(mirrorProg.u.uViewProj, false, viewProj);
  gl.uniform4fv(mirrorProg.u.uColor, color);
  gl.bindVertexArray(mirrorQuad.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, mirrorQuad.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(v));
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.bindVertexArray(null);
}

// Water: a dense [-1,1]^2 grid so waves can displace vertices (and per-vertex shading has something to work with).
const water = (() => {
  const N = 256, grid = new Float32Array((N + 1) * (N + 1) * 2), idx = new Uint32Array(N * N * 6);
  for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++) { grid[k++] = (i / N) * 2 - 1; grid[k++] = (j / N) * 2 - 1; }
  for (let j = 0, k = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + N + 1;
      idx.set([a, b, a + 1, a + 1, b, b + 1], k); k += 6;
    }
  const vao = gl.createVertexArray(), gridBuf = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf); gl.bufferData(gl.ARRAY_BUFFER, grid, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao, count: idx.length, grid, idx, flat: null, wire: null, indices: idx, attribs: [[gridBuf, 0, 2]] };
})();

// Per-face (flat) mode needs unshared vertices: every triangle gets its own three
// vertices that all carry the same face data. Built lazily, only when the mode is used.
function flatWater() {
  if (water.flat) return water.flat;
  const { grid, idx } = water;
  const corner = new Float32Array(idx.length * 2), center = new Float32Array(idx.length * 2);
  for (let t = 0; t < idx.length; t += 3) {
    let cx = 0, cy = 0;
    for (let k = 0; k < 3; k++) { cx += grid[idx[t + k] * 2]; cy += grid[idx[t + k] * 2 + 1]; }
    for (let k = 0; k < 3; k++) {
      corner.set([grid[idx[t + k] * 2], grid[idx[t + k] * 2 + 1]], (t + k) * 2);
      center.set([cx / 3, cy / 3], (t + k) * 2);
    }
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  [[corner, 0], [center, 1]].forEach(([data, loc]) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  });
  gl.bindVertexArray(null);
  return (water.flat = { vao, count: idx.length });
}

// obj: { data: { positions, normals, indices }, flat } — the mesh or a prop shape.
function flatOf(obj) {
  if (obj.flat) return obj.flat;
  const { positions: P3, normals: N3, indices: I } = obj.data;
  const pos = new Float32Array(I.length * 3), nrm = new Float32Array(I.length * 3), ctr = new Float32Array(I.length * 3);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const e1 = [P3[b] - P3[a], P3[b + 1] - P3[a + 1], P3[b + 2] - P3[a + 2]];
    const e2 = [P3[c] - P3[a], P3[c + 1] - P3[a + 1], P3[c + 2] - P3[a + 2]];
    let n = M.normalize(M.cross(e1, e2));
    // Orient like the smooth normals, so files with inconsistent winding still light correctly.
    const avg = [0, 1, 2].map((k) => N3[a + k] + N3[b + k] + N3[c + k]);
    if (M.dot(n, avg) < 0) n = [-n[0], -n[1], -n[2]];
    const cen = [0, 1, 2].map((k) => (P3[a + k] + P3[b + k] + P3[c + k]) / 3);
    for (const [j, v] of [[0, a], [1, b], [2, c]]) {
      const o = (t + j) * 3;
      pos.set([P3[v], P3[v + 1], P3[v + 2]], o); nrm.set(n, o); ctr.set(cen, o);
    }
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffers = [];
  [[pos, 0], [nrm, 1], [ctr, 2]].forEach(([data, loc]) => {
    const b = gl.createBuffer(); buffers.push(b);
    gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
  });
  gl.bindVertexArray(null);
  return (obj.flat = { vao, buffers, count: I.length });
}

let mesh = null; // { vao, count, center, scale }
let meshId = 0;   // bumps on every upload: part of the shadow map cache key

// ------------------------------------------------------------------ shadow volumes
// Two VAOs on the same volume vertices (vec4, w = extrusion flag): the volume's triangles
// (ibo), and the silhouette edges as GL_LINES (lbo, debug view).
function volumeVaos(vbo, ibo, lbo) {
  const out = [ibo, lbo].map((eb) => {
    const v = gl.createVertexArray();
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eb);
    return v;
  });
  gl.bindVertexArray(null);
  return out;
}

// Preprocessing, once per mesh: weld vertices by position (files often split them per
// normal), orient every triangle like the smooth normals, and build edge adjacency.
// obj: the central mesh or a prop instance ({ data, shadow }).
function shadowMesh(obj) {
  if (obj.shadow) return obj.shadow;
  const { positions: P3, normals: N3, indices: I } = obj.data;
  const ids = new Map(), remap = new Uint32Array(P3.length / 3), U = [];
  for (let v = 0; v < remap.length; v++) {
    const key = `${P3[v * 3]},${P3[v * 3 + 1]},${P3[v * 3 + 2]}`;
    let id = ids.get(key);
    if (id === undefined) { id = U.length / 3; ids.set(key, id); U.push(P3[v * 3], P3[v * 3 + 1], P3[v * 3 + 2]); }
    remap[v] = id;
  }
  const NU = U.length / 3;
  const tris = [], fn = [], fd = [];
  for (let t = 0; t < I.length; t += 3) {
    let a = remap[I[t]], b = remap[I[t + 1]], c = remap[I[t + 2]];
    if (a === b || b === c || a === c) continue;
    const pa = [U[a * 3], U[a * 3 + 1], U[a * 3 + 2]];
    const e1 = [U[b * 3] - pa[0], U[b * 3 + 1] - pa[1], U[b * 3 + 2] - pa[2]];
    const e2 = [U[c * 3] - pa[0], U[c * 3 + 1] - pa[1], U[c * 3 + 2] - pa[2]];
    let n = M.cross(e1, e2);
    if (!(Math.hypot(...n) > 0)) continue;
    const avg = [0, 1, 2].map((k) => N3[I[t] * 3 + k] + N3[I[t + 1] * 3 + k] + N3[I[t + 2] * 3 + k]);
    if (M.dot(n, avg) < 0) { [b, c] = [c, b]; n = [-n[0], -n[1], -n[2]]; }
    tris.push(a, b, c); fn.push(...n); fd.push(M.dot(n, pa));
  }
  // Edges: e0 -> e1 is the direction inside triangle et0; et1 is the neighbour (-1 = open edge).
  const T = tris.length / 3, edgeOf = new Map(), e0 = [], e1 = [], et0 = [], et1 = [];
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const u = tris[t * 3 + k], v = tris[t * 3 + (k + 1) % 3];
      const key = Math.min(u, v) * NU + Math.max(u, v);
      const e = edgeOf.get(key);
      if (e !== undefined && et1[e] === -1) et1[e] = t;
      else { edgeOf.set(key, e0.length); e0.push(u); e1.push(v); et0.push(t); et1.push(-1); } // >2 triangles: extra ones become open edges
    }
  // Static vertex buffer: [surface vertices (w = 1) | extruded copies (w = 0)].
  const verts = new Float32Array(NU * 8);
  for (let v = 0; v < NU; v++) { verts.set([U[v * 3], U[v * 3 + 1], U[v * 3 + 2], 1], v * 4); verts.set([U[v * 3], U[v * 3 + 1], U[v * 3 + 2], 0], (NU + v) * 4); }
  const vbo = gl.createBuffer(), ibo = gl.createBuffer(), lbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  const [vao, lineVao] = volumeVaos(vbo, ibo, lbo);
  return (obj.shadow = {
    vao, lineVao, buffers: [vbo, ibo, lbo], NU, T, tris: new Uint32Array(tris), fn: new Float32Array(fn), fd: new Float32Array(fd),
    e0: new Uint32Array(e0), e1: new Uint32Array(e1), et0: new Int32Array(et0), et1: new Int32Array(et1),
    // Worst case: silhouette mode = 2 caps per triangle + a quad per edge; triangle mode = 2 caps + 3 quads per triangle.
    lit: new Uint8Array(T), idx: new Uint32Array(Math.max(T * 6 + e0.length * 6, T * 24)), lines: new Uint32Array(e0.length * 2),
    count: 0, lineCount: 0, key: '',
  });
}

// Per light position (in model space), from the triangles facing away from the light (the
// dark side). Using the dark side as the near cap keeps the caps off lit surfaces, so there
// is no self-shadow acne there. Cached until the light moves relative to the model.
// - 'silhouette': one closed volume for the whole mesh: the dark triangles (near cap,
//   reversed so it faces the light) + the same triangles extruded (far cap) + a quad
//   extruded from every silhouette edge (an edge between a lit and a dark triangle, or a
//   dark triangle's open edge). Needs edge adjacency, i.e. a closed (2-manifold) mesh to be
//   exactly right.
// - 'triangles': every dark triangle casts its own closed prism: its two caps and a quad on
//   each of its 3 edges. No adjacency needed (works on any triangle soup), but the inner
//   quads, which the silhouette version skips because neighbours' quads cancel, are all
//   drawn: several times the triangles and much more stencil fill. Overlapping prisms just
//   count higher.
// The silhouette edges are collected in both modes, for the debug view.
function updateShadowVolume(obj, model, dir) {
  const s = shadowMesh(obj);
  // The light direction is a point at infinity (w = 0): into model space with the inverse.
  const inv = M.invert(model);
  const L = [0, 1, 2].map((k) => inv[k] * dir[0] + inv[4 + k] * dir[1] + inv[8 + k] * dir[2]);
  const perTri = P.volumeMode === 'triangles';
  const key = L.map((v) => v.toFixed(5)).join() + P.volumeMode;
  if (key === s.key) return s;
  s.key = key;
  const { NU, T, tris, fn, lit, idx, lines, e0, e1, et0, et1 } = s;
  let n = 0, nl = 0;
  // Side quad on the edge u -> v (wound like the dark triangle it belongs to), so it faces
  // out of the volume.
  const side = (u, v) => { idx[n++] = u; idx[n++] = v; idx[n++] = v + NU; idx[n++] = u; idx[n++] = v + NU; idx[n++] = u + NU; };
  for (let t = 0; t < T; t++) {
    lit[t] = fn[t * 3] * L[0] + fn[t * 3 + 1] * L[1] + fn[t * 3 + 2] * L[2] > 0 ? 1 : 0;
    if (lit[t]) continue;
    const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
    idx[n++] = a; idx[n++] = c; idx[n++] = b;                     // near cap
    idx[n++] = a + NU; idx[n++] = b + NU; idx[n++] = c + NU;      // far cap
    if (perTri) { side(a, b); side(b, c); side(c, a); }
  }
  for (let e = 0; e < e0.length; e++) {
    const d0 = !lit[et0[e]], d1 = et1[e] >= 0 && !lit[et1[e]];
    if (d0 === d1) continue;                                      // not a silhouette edge
    lines[nl++] = e0[e]; lines[nl++] = e1[e];
    if (!perTri) { const [u, v] = d0 ? [e0[e], e1[e]] : [e1[e], e0[e]]; side(u, v); }
  }
  s.count = n; s.lineCount = nl;
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.buffers[1]);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx.subarray(0, n), gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.buffers[2]);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lines.subarray(0, nl), gl.DYNAMIC_DRAW);
  return s;
}

function uploadGeometry({ positions, normals, indices }) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffers = [];
  const buf = (target, data) => { const b = gl.createBuffer(); buffers.push(b); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); };
  buf(gl.ARRAY_BUFFER, positions);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  buf(gl.ARRAY_BUFFER, normals);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
  buf(gl.ELEMENT_ARRAY_BUFFER, indices);
  gl.bindVertexArray(null);
  return { vao, buffers, attribs: [[buffers[0], 0, 3], [buffers[1], 1, 3]], indices, wire: null };
}

// ------------------------------------------------------------------ wireframe
// WebGL has no polygon line mode: each geometry gets a GL_LINES index buffer with its
// unique triangle edges, in a VAO sharing the geometry's attribute buffers, so it is
// drawn through the same program (same transforms, wave displacement) with uWire on.
// g: { attribs: [[buffer, location, size]], indices, wire } — built lazily, once.
function wireOf(g) {
  if (g.wire) return g.wire;
  const I = g.indices, seen = new Set(), lines = [];
  let n = 0;
  for (let k = 0; k < I.length; k++) n = Math.max(n, I[k]);
  n += 1;
  for (let t = 0; t < I.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = I[t + e], b = I[t + (e + 1) % 3], key = Math.min(a, b) * n + Math.max(a, b);
      if (!seen.has(key)) { seen.add(key); lines.push(a, b); }
    }
  const vao = gl.createVertexArray(), ebo = gl.createBuffer();
  gl.bindVertexArray(vao);
  for (const [buf, loc, size] of g.attribs) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(lines), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return (g.wire = { vao, buffers: [ebo], count: lines.length });
}
const drawWire = (g) => { const w = wireOf(g); gl.bindVertexArray(w.vao); gl.drawElements(gl.LINES, w.count, gl.UNSIGNED_INT, 0); };

function uploadMesh({ positions, normals, indices }) {
  if (mesh) {
    for (const m of [mesh, mesh.flat, mesh.shadow, mesh.wire]) if (m) { gl.deleteVertexArray(m.vao); if (m.lineVao) gl.deleteVertexArray(m.lineVao); m.buffers.forEach((b) => gl.deleteBuffer(b)); }
  }
  const { vao, buffers, attribs } = uploadGeometry({ positions, normals, indices });

  // Normalize: center on bounding box, fit largest extent into 2 units.
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3)
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], positions[i + k]); max[k] = Math.max(max[k], positions[i + k]); }
  const center = min.map((v, k) => (v + max[k]) / 2);
  const scale = 2 / Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-6);
  meshId++;
  mesh = { vao, buffers, attribs, indices, wire: null, flat: null, data: { positions, normals, indices }, count: indices.length, center, scale, min, max, tris: indices.length / 3, verts: positions.length / 3 };
}

// ------------------------------------------------------------------ props
// Rough, non-metallic boxes and spheres standing on the ground around the model.
// Placed by azimuth (degrees from +Z toward +X) and distance from the model's axis;
// the default camera looks in from ~34°, so that sector is left clear.
const SHAPES = Object.fromEntries(Object.entries({ box, sphere, pyramid, torus }).map(([k, make]) => {
  const data = make();
  return [k, { data, flat: null, count: data.indices.length, ...uploadGeometry(data) }];
}));
const PROPS = [
  { shape: 'box',    az: 95,   r: 1.6,  size: [0.5, 0.5, 0.5],    yaw: 20 },
  { shape: 'sphere', az: 135,  r: 1.7,  size: 0.3 },
  { shape: 'box',    az: -40,  r: 1.5,  size: [0.35, 0.75, 0.35], yaw: -15 },
  { shape: 'sphere', az: -5,   r: 1.55, size: 0.2 },
  { shape: 'box',    az: 175,  r: 1.9,  size: [0.8, 0.25, 0.5],   yaw: 35 },
  { shape: 'sphere', az: -100, r: 1.8,  size: 0.4 },
  { shape: 'box',    az: 60,   r: 2.2,  size: [0.3, 0.3, 0.3],    yaw: 50 },
].map((p) => ({ ...p, data: SHAPES[p.shape].data, shadow: null }));

// ------------------------------------------------------------------ flying objects
// A pyramid and a torus hovering above the ground at a height set in the UI, each spinning
// about its own tilted axis. Placed like the props (azimuth, distance from the model's
// axis); `radius` = bounding sphere of the unit shape (for the shadow-map fit).
const FLYERS = [
  { shape: 'pyramid', az: -70, r: 1.5, size: 0.55, radius: Math.sqrt(0.75), color: 'pyramidColor', axis: [0.25, 1, 0.1], rate: 1 },
  { shape: 'torus', az: 150, r: 1.45, size: 0.3, radius: 1.35, color: 'torusColor', axis: [1, 0.35, 0.2], rate: -0.7 },
].map((f) => ({ ...f, axis: M.normalize(f.axis), data: SHAPES[f.shape].data, shadow: null }));
let flyerSpin = 0;   // radians, advances while the animation runs

// World matrix: center flyerHeight above the ground, rotated by the spin about the flyer's axis.
function flyerMatrix(f, groundY) {
  const a = (f.az * Math.PI) / 180, r = f.r * P.propSpread;
  return M.multiply(M.translation(r * Math.sin(a), groundY + P.flyerHeight, r * Math.cos(a)),
    M.multiply(M.axisRotation(f.axis, flyerSpin * f.rate), M.scaling(f.size, f.size, f.size)));
}

// ------------------------------------------------------------------ VSM bleed planes
// Two thin square slabs stacked over the ground: a small one just above it, a big one high
// up. Where the ground is in the big slab's shadow next to the small slab's shadow, the VSM
// filter kernel mixes the two occluder depths -> large variance -> Chebyshev's bound lets
// light through: a lit outline of the small slab appears inside the big slab's shadow.
const BLEED_THICK = 0.03;
const BLEED = [
  { size: 'bleedLowSize', h: 'bleedLowH', yaw: 'bleedLowYaw', color: 'bleedLowColor' },
  { size: 'bleedHighSize', h: 'bleedHighH', yaw: null, color: 'bleedHighColor' },
].map((b) => ({ ...b, data: SHAPES.box.data, shadow: null }));

// World matrix: slab centered on the column at (bleedAz, bleedDist), its middle h above the ground.
function bleedMatrix(b, groundY) {
  const a = (P.bleedAz * Math.PI) / 180, s = P[b.size];
  return M.multiply(M.translation(P.bleedDist * Math.sin(a), groundY + P[b.h], P.bleedDist * Math.cos(a)),
    M.multiply(M.rotationY(((b.yaw ? P[b.yaw] : 0) * Math.PI) / 180), M.scaling(s, BLEED_THICK, s)));
}
const bleedRadius = (b) => Math.hypot(P[b.size], P[b.size], BLEED_THICK) / 2;

// ------------------------------------------------------------------ tree
// Bark: indexed geometry drawn like the props (all evaluation modes, both shadow
// techniques). Foliage: textured cards, alpha-tested, always lit per fragment.
const TREE = (() => {
  const t = buildTree();
  const bark = { data: t.bark, flat: null, count: t.bark.indices.length, ...uploadGeometry(t.bark) };
  const vao = gl.createVertexArray(), leafAttribs = [];
  gl.bindVertexArray(vao);
  for (const [data, loc, n] of [[t.leaves.positions, 0, 3], [t.leaves.normals, 1, 3], [t.leaves.uvs, 3, 2]]) {
    const buf = gl.createBuffer(); leafAttribs.push([buf, loc, n]);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, t.leaves.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  // Mipmapped foliage texture; anisotropic filtering keeps cards sharp at grazing angles.
  const img = leafTexture(512), tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + LEAF_UNIT);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, img.width, img.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, img.data);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  gl.activeTexture(gl.TEXTURE0);
  return {
    bark, leaves: { vao, count: t.leaves.indices.length, attribs: leafAttribs, indices: t.leaves.indices, wire: null }, crown: t.crown, bound: t.bound,
    shadowObj: { data: t.bark, shadow: null },   // stencil-volume cache (bark)
    cards: t.leaves,                              // foliage stencil volumes are built from these
    leafVol: null,
  };
})();

// ------------------------------------------------------------------ foliage shadow volumes
// Deliberately crude: each card casts its whole quad, ignoring the alpha mask, so leaf
// shadows are rectangles (wrong, but cheap and shows what the mask buys). A flat card needs
// no silhouette search: the side facing away from the light is the dark side, so per card
//   near cap = the lit side, far cap = the dark side extruded, side quads on the 4 edges
// (the same windings updateShadowVolume() uses for closed meshes).
const LEAF_CAP_OFFSET = 0.01;   // world units, see shadowVS

// The card as one cell in (u, v): corners counter-clockwise, so the front normal is
// cross(dP/du, dP/dv); all four edges are boundary edges.
const LEAF_QUAD = { uv: [0, 0, 1, 0, 1, 1, 0, 1], tris: [0, 1, 2, 0, 2, 3], edges: [0, 1, 1, 2, 2, 3, 3, 0] };

// Built once: every card's quad (tree space).
function leafVolumeMesh() {
  if (TREE.leafVol) return TREE.leafVol;
  const tpl = LEAF_QUAD, { positions: CP, uvs: CU } = TREE.cards;
  const cards = CP.length / 12, nv = tpl.uv.length / 2, NU = cards * nv;
  const verts = new Float32Array(NU * 8), normals = new Float32Array(cards * 3);
  for (let c = 0; c < cards; c++) {
    // Card corners by uv: the card is a parallelogram P(u, v) = P00 + u Pu + v Pv.
    const corner = (u, v) => {
      for (let k = 0; k < 4; k++) {
        const q = c * 4 + k;
        if (CU[q * 2] === u && CU[q * 2 + 1] === v) return [CP[q * 3], CP[q * 3 + 1], CP[q * 3 + 2]];
      }
    };
    const P00 = corner(0, 0), Pu = M.sub(corner(1, 0), P00), Pv = M.sub(corner(0, 1), P00);
    normals.set(M.cross(Pu, Pv), c * 3);
    for (let k = 0; k < nv; k++) {
      const u = tpl.uv[k * 2], v = tpl.uv[k * 2 + 1], o = c * nv + k;
      const p = [0, 1, 2].map((a) => P00[a] + Pu[a] * u + Pv[a] * v);
      verts.set([...p, 0.5], o * 4);           // surface, nudged (near cap)
      verts.set([...p, 0], (NU + o) * 4);      // extruded (far cap)
    }
  }
  // A card is flat and open: its silhouette from any light is its outline, all 4 edges.
  const lines = new Uint32Array(cards * tpl.edges.length);
  for (let c = 0; c < cards; c++) for (let e = 0; e < tpl.edges.length; e++) lines[c * tpl.edges.length + e] = c * nv + tpl.edges[e];
  const vbo = gl.createBuffer(), ibo = gl.createBuffer(), lbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lbo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lines, gl.STATIC_DRAW);
  const [vao, lineVao] = volumeVaos(vbo, ibo, lbo);
  const perCard = tpl.tris.length * 2 + tpl.edges.length * 3;   // 2 caps + 2 triangles per edge
  return (TREE.leafVol = { vao, lineVao, buffers: [vbo, ibo, lbo], tpl, cards, nv, NU, normals,
    idx: new Uint32Array(cards * perCard), count: 0, lineCount: lines.length, key: '' });
}

// Index buffer for the current light direction (cached until it changes relative to the tree).
function updateLeafVolume(model, dir) {
  const s = leafVolumeMesh();
  const inv = M.invert(model);
  const L = [0, 1, 2].map((k) => inv[k] * dir[0] + inv[4 + k] * dir[1] + inv[8 + k] * dir[2]);
  const key = L.map((v) => v.toFixed(5)).join();
  if (key === s.key) return s;
  s.key = key;
  const { tpl: { tris, edges }, cards, nv, NU, normals, idx } = s;
  let n = 0;
  for (let c = 0; c < cards; c++) {
    const b = c * nv;
    const lit = normals[c * 3] * L[0] + normals[c * 3 + 1] * L[1] + normals[c * 3 + 2] * L[2] > 0;
    for (let t = 0; t < tris.length; t += 3) {
      const x = b + tris[t], y = b + tris[t + 1], z = b + tris[t + 2];
      // Front lit: dark side = front reversed. Front dark: dark side = front.
      if (lit) { idx[n++] = x; idx[n++] = y; idx[n++] = z; idx[n++] = x + NU; idx[n++] = z + NU; idx[n++] = y + NU; }
      else { idx[n++] = x; idx[n++] = z; idx[n++] = y; idx[n++] = x + NU; idx[n++] = y + NU; idx[n++] = z + NU; }
    }
    for (let e = 0; e < edges.length; e += 2) {
      // Side quad wound along the dark side's edge, so it faces out of the volume.
      const [u, v] = lit ? [b + edges[e + 1], b + edges[e]] : [b + edges[e], b + edges[e + 1]];
      idx[n++] = u; idx[n++] = v; idx[n++] = v + NU;
      idx[n++] = u; idx[n++] = v + NU; idx[n++] = u + NU;
    }
  }
  s.count = n;
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.buffers[1]);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx.subarray(0, n), gl.DYNAMIC_DRAW);
  return s;
}

function treeMatrix(groundY) {
  const a = (P.treeAz * Math.PI) / 180;
  return M.multiply(M.translation(P.treeDist * Math.sin(a), groundY, P.treeDist * Math.cos(a)),
    M.multiply(M.rotationY((P.treeYaw * Math.PI) / 180), M.scaling(P.treeScale, P.treeScale, P.treeScale)));
}
// World-space bounding sphere [x, y, z, r] of the whole tree.
function treeSphere(tm) {
  return [...M.transformPoint(tm, ...TREE.crown), TREE.bound * P.treeScale];
}

// World matrix of a prop resting on the ground at height groundY.
function propMatrix(p, groundY) {
  const a = (p.az * Math.PI) / 180, r = p.r * P.propSpread;
  const [sx, sy, sz] = p.shape === 'sphere' ? [p.size, p.size, p.size] : p.size;   // unit-radius sphere, unit cube
  const halfH = p.shape === 'sphere' ? p.size : sy / 2;
  return M.multiply(M.translation(r * Math.sin(a), groundY + halfH, r * Math.cos(a)),
    M.multiply(M.rotationY(((p.yaw ?? 0) * Math.PI) / 180), M.scaling(sx, sy, sz)));
}

// ------------------------------------------------------------------ colors
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
// When gamma correction is on, treat picked colors as sRGB and light in linear space.
const col = (h) => (P.gamma ? hex(h).map((c) => Math.pow(c, 2.2)) : hex(h));

// ------------------------------------------------------------------ camera / interaction
const cam = { yaw: 0.6, pitch: 0.3, dist: 4.6 };
for (const k of ['yaw', 'pitch', 'dist']) if (query.has(k)) cam[k] = +query.get(k);
let spin = 0;
let drag = null;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  document.activeElement?.blur?.();     // keys go to the scene (free camera), not a panel control
  drag = { x: e.clientX, y: e.clientY, light: e.shiftKey || e.button === 2 };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  if (drag.light) {
    P.lightAzimuth = ((P.lightAzimuth - dx * 0.5) % 360 + 360) % 360;
    P.lightElevation = Math.max(-89, Math.min(89, P.lightElevation + dy * 0.5));
    syncUI();
  } else {
    cam.yaw -= dx * 0.008;
    cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch + dy * 0.008));
  }
});
canvas.addEventListener('pointerup', () => (drag = null));
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (P.freeCam) { if (free.pos) free.pos = free.pos.map((v, k) => v - camForward()[k] * e.deltaY * 0.005); }
  else cam.dist = Math.max(1.2, Math.min(80, cam.dist * Math.exp(e.deltaY * 0.001)));
}, { passive: false });

// Free camera: position + the same yaw/pitch as the orbit camera (dragging works the same
// way: in orbit mode it swings the eye around the origin, here it turns the view in place).
// Turning it on starts from the current orbit eye. Keys are ignored while a control that
// takes letters (a dropdown's type-ahead, a text field) has focus.
const free = { pos: null, keys: new Set() };
const camForward = () => [-Math.cos(cam.pitch) * Math.sin(cam.yaw), -Math.sin(cam.pitch), -Math.cos(cam.pitch) * Math.cos(cam.yaw)];
const FREE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight']);
addEventListener('keydown', (e) => {
  const t = e.target, typing = /^(SELECT|TEXTAREA)$/.test(t.tagName) || (t.tagName === 'INPUT' && !/^(checkbox|range|color)$/.test(t.type));
  if (!P.freeCam || !FREE_KEYS.has(e.code) || typing) return;
  free.keys.add(e.code);
});
addEventListener('keyup', (e) => free.keys.delete(e.code));
addEventListener('blur', () => free.keys.clear());

// Unit vector toward the (directional) light.
function lightDirection() {
  const az = (P.lightAzimuth * Math.PI) / 180, el = (P.lightElevation * Math.PI) / 180;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
}
const LIGHT_MARKER_DIST = 3.5;   // the marker only shows where the light comes from

// ------------------------------------------------------------------ render
const splitEl = document.getElementById('split');
const helpEl = document.getElementById('help');
const splitL = splitEl.querySelector('.l'), splitR = splitEl.querySelector('.r');
let last = performance.now();

// FPS widget: frames per second averaged over ~0.5 s, the mean frame time, and a graph of
// the last 80 frame times (bar height: 0 .. 50 ms; dashed line at 16.7 ms = 60 fps).
const fpsEl = document.getElementById('fps');
const fpsNum = fpsEl.querySelector('b'), fpsMs = fpsEl.querySelector('span'), fpsGraph = fpsEl.querySelector('canvas');
const fpsCtx = fpsGraph.getContext('2d');
const fpsStat = { times: [], acc: 0, frames: 0, last: 0 };
function updateFps(now) {
  const f = fpsStat;
  if (f.last) {
    const dt = now - f.last;
    f.times.push(dt); if (f.times.length > fpsGraph.width) f.times.shift();
    f.acc += dt; f.frames++;
    if (f.acc >= 500) {
      fpsNum.textContent = Math.round((1000 * f.frames) / f.acc);
      fpsMs.textContent = `${(f.acc / f.frames).toFixed(1)} ms`;
      f.acc = 0; f.frames = 0;
    }
    const W = fpsGraph.width, H = fpsGraph.height, y = (ms) => H - Math.min(ms / 50, 1) * H;
    fpsCtx.clearRect(0, 0, W, H);
    f.times.forEach((t, i) => {
      fpsCtx.fillStyle = t > 33.4 ? '#e0604a' : t > 17.5 ? '#e0b84a' : '#5fbf7f';
      fpsCtx.fillRect(W - f.times.length + i, y(t), 1, H - y(t));
    });
    fpsCtx.fillStyle = '#8a919e88';
    for (let x = 0; x < W; x += 4) fpsCtx.fillRect(x, Math.round(y(16.7)), 2, 1);
  }
  f.last = now;
}

function frame(now) {
  updateFps(now);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (P.autoRotate) spin += (dt * P.rotateSpeed * Math.PI) / 180;
  if (P.flyersOn && P.flyersAnimate) flyerSpin += (dt * P.flyerSpeed * Math.PI) / 180;
  if (P.lightOrbit) { P.lightAzimuth = (P.lightAzimuth + dt * P.lightSpeed) % 360; syncUI(['lightAzimuth']); }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  gl.viewport(0, 0, w, h);
  const bg = hex(P.bg);
  gl.clearColor(bg[0], bg[1], bg[2], 1);
  gl.clearStencil(0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);

  splitEl.style.display = P.split ? 'block' : 'none';
  splitL.textContent = MODELS[P.splitLeft].short;
  splitR.textContent = MODELS[P.splitRight].short;
  splitEl.style.left = `${P.splitPos * 100}%`;

  if (!mesh) { requestAnimationFrame(frame); return; }

  const camFwd = camForward();
  let eye = camFwd.map((v) => -v * cam.dist);            // orbit: on a sphere, looking at the origin
  if (P.freeCam) {
    if (!free.pos) free.pos = eye;
    const k = free.keys, right = M.normalize(M.cross(camFwd, [0, 1, 0]));
    const ax = (+k.has('KeyD')) - (+k.has('KeyA')), az = (+k.has('KeyW')) - (+k.has('KeyS')), ay = (+k.has('KeyE')) - (+k.has('KeyQ'));
    const step = P.freeCamSpeed * dt * (k.has('ShiftLeft') || k.has('ShiftRight') ? 3 : 1);
    free.pos = free.pos.map((v, i) => v + (camFwd[i] * az + right[i] * ax + [0, 1, 0][i] * ay) * step);
    eye = free.pos;
  } else free.pos = null;
  const view = M.lookAt(eye, eye.map((v, i) => v + camFwd[i]), [0, 1, 0]);
  helpEl.textContent = P.freeCam
    ? 'Free camera: W/A/S/D move · Q/E down/up · Shift faster · Drag: look · Shift/Right-drag: move light · Wheel: dolly'
    : 'Drag: orbit camera · Shift/Right-drag: move light · Wheel: zoom · Drop a .glb/.obj/.stl to load';
  const proj = M.perspective((P.fov * Math.PI) / 180, w / h, 0.05, 400);

  const objNorm = M.multiply(M.scaling(mesh.scale, mesh.scale, mesh.scale), M.translation(-mesh.center[0], -mesh.center[1], -mesh.center[2]));
  let model = objNorm;
  if (P.upAxis === 'Z') model = M.multiply(M.rotationX(-Math.PI / 2), model);
  if (P.flipZ) model = M.multiply(M.rotationY(Math.PI), model);
  model = M.multiply(M.rotationY(spin), model);

  const ld = lightDirection();
  const lp = ld.map((v) => v * LIGHT_MARKER_DIST);   // marker position only
  if (P.irrOn || P.debug === 'irradiance' || P.cubeView !== 'off') updateEnvironment(ld);
  gl.viewport(0, 0, w, h);

  // Uniforms shared by every lit surface (light, camera, shading-model switches).
  // `pass` = { view, eye, clip }: the normal view, or the one reflected in the mirror.
  const setShared = (u, pass) => {
    gl.uniformMatrix4fv(u.uView, false, pass.view);
    gl.uniformMatrix4fv(u.uProj, false, proj);
    gl.uniform3fv(u.uCamPos, pass.eye);
    gl.uniform4fv(u.uClipPlane, pass.clip);
    gl.uniform3fv(u.uLightDir, ld);
    gl.uniform3fv(u.uLightColor, col(P.lightColor));
    gl.uniform1f(u.uLightIntensity, P.lightIntensity);
    gl.uniform1f(u.uBlinnExpScale, P.blinnMatch ? 4 : 1);
    // In the shadow pass only the ambient term survives.
    gl.uniform3f(u.uTerms, +P.ambientOn, pass.shadow ? 0 : +P.diffuseOn, pass.shadow ? 0 : +P.specularOn);
    gl.uniform1i(u.uTwoSided, P.twoSided);
    gl.uniform1i(u.uSpecOcclusion, P.specOcclusion);
    gl.uniform1i(u.uGgxMasking, P.ggxMasking);
    gl.uniform1i(u.uOrenNayar, P.orenNayar);
    gl.uniform1i(u.uModelA, MODELS[P.split ? P.splitLeft : P.shadingModel].id);
    gl.uniform1i(u.uModelB, MODELS[P.splitRight].id);
    gl.uniform1i(u.uSplit, P.split);
    gl.uniform1f(u.uSplitX, P.splitPos * w);
    gl.uniform1i(u.uMode, { fragment: 0, vertex: 1, face: 2 }[P.evalMode]);
    gl.uniform1i(u.uGamma, P.gamma);
    gl.uniform1i(u.uDebug, { shaded: 0, normals: 1, irradiance: 2 }[P.debug]);
    gl.uniform1i(u.uIrrOn, P.irrOn);
    gl.uniform1f(u.uIrrStrength, P.irrStrength);
    gl.uniform1i(u.uIrradiance, IRR_UNIT);
    gl.uniform1i(u.uWire, !!pass.wire);
    gl.uniform1i(u.uShadowMap, useShadowMap);
    gl.uniform1i(u.uShadowTex, SHADOW_UNIT);
    gl.uniformMatrix4fv(u['uShadowMats[0]'], false, shadowMap.mats);
    gl.uniform1i(u.uCascades, shadowMap.count);
    gl.uniform4fv(u.uCascadeSplits, shadowMap.splits);
    gl.uniform3fv(u.uCascadeEye, eye);
    gl.uniform3fv(u.uCascadeFwd, camFwd);
    gl.uniform1i(u.uCascadeDebug, P.showCascades && shadowMap.count > 1);
    gl.uniform4fv(u.uShadowDepthPlane, shadowMap.depthPlane);
    gl.uniform1f(u.uShadowBias, P.shadowBias);
    gl.uniform1f(u.uShadowNormalBias, P.shadowNormalBias);
    gl.uniform1i(u.uShadowPcf, P.shadowPcf);
    gl.uniform1f(u.uShadowSoftness, P.shadowSoftness);
    gl.uniform1i(u.uPcfMode, { grid: 0, gauss: 1, poisson: 2, rotated: 3, dither4: 4, uniform: 5 }[P.pcfMode]);
    gl.uniform1f(u.uPcfSigma, P.pcfSigma);
    gl.uniform1i(u.uPcfTaps, P.pcfTaps);
    gl.uniform1i(u.uPcss, P.pcssOn);
    gl.uniform1f(u.uPcssTan, Math.tan((P.pcssLightSize * Math.PI) / 180));
    gl.uniform1f(u.uPcssSearch, P.pcssSearch);
    gl.uniform1i(u.uPcssTaps, P.pcssTaps);
    gl.uniform1i(u.uShadowDepthRaw, SHADOW_VIEW_UNIT);
    gl.uniformMatrix4fv(u['uShadowInv[0]'], false, shadowMap.invMats);
    gl.uniform1i(u.uShadowFilter, shadowFilterId);
    gl.uniform1i(u.uVsmTex, VSM_UNIT);
    gl.uniform1f(u.uVsmMinVariance, P.vsmMinVariance);
    gl.uniform1f(u.uVsmBleed, P.vsmBleed);
    gl.uniform2fv(u.uEvsmExp, evsmExponents());
  };
  const setMaterial = (u, m) => {
    gl.uniform3fv(u.uAmbientColor, col(m.ambient));
    gl.uniform1f(u.uKa, m.ka);
    gl.uniform3fv(u.uDiffuseColor, col(m.diffuse));
    gl.uniform1f(u.uKd, m.kd);
    gl.uniform3fv(u.uSpecularColor, col(m.specular));
    gl.uniform1f(u.uKs, m.ks);
    gl.uniform1f(u.uShininess, m.shininess);
    gl.uniform1f(u.uRoughness, m.roughness);
    gl.uniform1f(u.uMetalness, m.metalness);
  };

  // Lowest point of the (transformed) model: the ground (water or tiles) sits just under it.
  let minY = Infinity;
  for (let c = 0; c < 8; c++) {
    const p = M.transformPoint(model, c & 1 ? mesh.max[0] : mesh.min[0], c & 2 ? mesh.max[1] : mesh.min[1], c & 4 ? mesh.max[2] : mesh.min[2]);
    minY = Math.min(minY, p[1]);
  }
  const groundY = minY + P.waterOffset;

  // Tiling: one translation per grid cell on the ground (world X by world Z), centered on the
  // origin. Every scene object is drawn (and casts shadows) once per entry.
  const tiles = [];
  const nx = P.tileOn ? Math.max(1, Math.round(P.tilesX)) : 1, nz = P.tileOn ? Math.max(1, Math.round(P.tilesY)) : 1;
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++)
      tiles.push(M.translation((i - (nx - 1) / 2) * P.tileSpacing, 0, (j - (nz - 1) / 2) * P.tileSpacing));
  const tiled = (m) => tiles.map((t) => M.multiply(t, m));
  // The ground grows to hold the whole grid.
  const groundSize = P.waterSize + Math.hypot(nx - 1, nz - 1) * P.tileSpacing / 2;

  // Shadow map pass (before any lit drawing): the model and the props cast.
  const useShadowMap = P.shadows && P.shadowTech === 'map';
  // Without float render targets VSM falls back to PCF.
  const shadowFilterId = { nearest: 0, bilinear: 1, pcf: 2, vsm: shadowMap.vsmOk ? 3 : 2, evsm: shadowMap.vsmOk ? 4 : 2 }[P.shadowFilter];
  gl.bindSampler(SHADOW_UNIT, P.shadowFilter === 'nearest' ? shadowMap.cmpNearest : shadowMap.cmpLinear);
  if (useShadowMap) {
    // Bounding spheres: the model's box corners; a prop's center plus its half-diagonal.
    let modelR = 0;
    for (let c = 0; c < 8; c++)
      modelR = Math.max(modelR, Math.hypot(...M.transformPoint(model, c & 1 ? mesh.max[0] : mesh.min[0], c & 2 ? mesh.max[1] : mesh.min[1], c & 4 ? mesh.max[2] : mesh.min[2])));
    const casters = tiled(model).map((m) => [mesh, m, [m[12], m[13], m[14], modelR]]);
    if (P.propsOn) for (const p of PROPS) for (const m of tiled(propMatrix(p, groundY)))
      casters.push([SHAPES[p.shape], m, [m[12], m[13], m[14], p.shape === 'sphere' ? p.size : Math.hypot(...p.size) / 2]]);
    if (P.flyersOn) for (const f of FLYERS) for (const m of tiled(flyerMatrix(f, groundY)))
      casters.push([SHAPES[f.shape], m, [m[12], m[13], m[14], f.radius * f.size]]);
    if (P.bleedOn) for (const b of BLEED) for (const m of tiled(bleedMatrix(b, groundY)))
      casters.push([SHAPES.box, m, [m[12], m[13], m[14], bleedRadius(b)]]);
    const cutouts = [];
    if (P.treeOn) for (const tm of tiled(treeMatrix(groundY))) {
      const sph = treeSphere(tm);
      casters.push([TREE.bark, tm, sph]);
      cutouts.push([TREE.leaves, tm, sph]);
    }
    // The real camera, for the view-dependent warps (PSM / LiSPSM).
    const fwd = camFwd, right = M.normalize(M.cross(fwd, [0, 1, 0]));
    const tanY = Math.tan((P.fov * Math.PI) / 360);
    const shadowCam = { eye, fwd, right, up: M.cross(right, fwd), tanY, tanX: tanY * (w / h), near: 0.05 };
    const warped = P.shadowProj !== 'ortho' || P.shadowFocus || P.shadowCascades || P.shadowSnap;   // depends on the camera
    const key = [meshId, P.shadowSnap, ...ld, ...model, groundY, P.propsOn, P.propSpread, P.flyersOn, P.flyersOn ? [flyerSpin, P.flyerHeight] : '',
      P.bleedOn, P.bleedOn ? [P.bleedAz, P.bleedDist, P.bleedLowH, P.bleedHighH, P.bleedLowSize, P.bleedHighSize, P.bleedLowYaw] : '', P.shadowRes, momentsOn(), evsmOn() ? evsmExponents() : '', P.vsmBlur,
      P.treeOn, P.treeAz, P.treeDist, P.treeScale, P.treeYaw, P.leafAlphaCut, P.shadowProj, P.waterOn, groundSize, P.tileOn, nx, nz, P.tileSpacing,
      P.shadowFocus, P.shadowCascades, P.cascadeCount, P.cascadeLambda, P.cascadeFar, P.shadowBias, P.shadowNormalBias, P.shadowSoftness, P.pcssOn, P.pcssSearch,
      ...(warped ? [...eye, ...camFwd, P.fov, w / h, P.lispsmN, P.psmNear] : [])].join();
    renderShadowMap(ld, casters, cutouts, key, shadowCam, groundSize, groundY);
    shadowModeEl.textContent = shadowMap.mode;
    gl.viewport(0, 0, w, h);
  }

  // Wireframe: push every filled polygon of the main view slightly back (the same offset
  // in every pass, so the mirror and stencil-shadow depth tests still match), so the lines
  // drawn over them at their true depth win the depth test instead of z-fighting.
  if (P.wireframe) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1); }

  const drawScene = (pass) => {
    if (P.skyOn && !pass.shadow && !pass.wire) {
      const { u } = skyProg;
      gl.useProgram(skyProg.p);
      gl.uniformMatrix4fv(u.uInvViewProj, false, M.invert(M.multiply(proj, pass.view)));
      gl.uniform3fv(u.uSunDir, ld);
      gl.uniform3fv(u.uZenith, col(P.skyZenith));
      gl.uniform3fv(u.uHorizon, col(P.skyHorizon));
      gl.uniform1f(u.uExposure, P.skyExposure);
      gl.uniform1f(u.uSunSize, (P.skySunSize * Math.PI) / 180);
      gl.uniform3fv(u.uBg, bg);
      gl.uniform1i(u.uGamma, P.gamma);
      // Infinitely far away: no depth test or write, everything else draws over it.
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      gl.bindVertexArray(lightVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    }
    if (P.waterOn) {
      const { u } = waterProg;
      gl.useProgram(waterProg.p);
      setShared(u, pass);
      const tiles = P.ground === 'tiles', plane = P.ground === 'plane';
      if (plane) setMaterial(u, { ambient: '#ffffff', ka: P.planeKa, diffuse: P.planeColor, kd: P.planeKd,
        specular: P.planeSpecColor, ks: P.planeKs, shininess: P.planeShininess,
        roughness: P.planeRoughness, metalness: P.planeMetalness });
      else if (tiles) setMaterial(u, { ambient: '#ffffff', ka: P.tileKa, diffuse: P.tileColor, kd: P.tileKd,
        specular: P.tileSpecColor, ks: P.tileKs, shininess: P.tileShininess,
        roughness: P.tileRoughness, metalness: P.tileMetalness });
      else setMaterial(u, { ambient: P.waterColor, ka: P.waterKa, diffuse: P.waterColor, kd: P.waterKd,
        specular: P.waterSpecColor, ks: P.waterKs, shininess: P.waterShininess,
        roughness: P.waterRoughness, metalness: P.waterMetalness });
      gl.uniform1i(u.uGround, { water: 0, tiles: 1, plane: 2 }[P.ground]);
      gl.uniform1i(u.uTilePattern, { grid: 0, checker: 1, brick: 2 }[P.tilePattern]);
      gl.uniform1f(u.uTileSize, P.tileSize);
      gl.uniform1f(u.uGroutWidth, P.groutWidth);
      gl.uniform1f(u.uTileBevel, P.tileBevel);
      gl.uniform1f(u.uTileVariation, P.tileVariation);
      gl.uniform1f(u.uGroutGloss, P.groutGloss);
      gl.uniform3fv(u.uTileColor, col(P.tileColor));
      gl.uniform3fv(u.uTileColor2, col(P.tileColor2));
      gl.uniform3fv(u.uGroutColor, col(P.groutColor));
      gl.uniform1f(u.uWaterY, groundY);
      gl.uniform1f(u.uWaterSize, groundSize);
      gl.uniform3fv(u.uBg, bg);
      gl.uniform1f(u.uTime, now / 1000);
      gl.uniform1f(u.uWaveHeight, P.ground === 'water' ? P.waveHeight : 0);  // floors are flat
      gl.uniform1f(u.uBump, P.bump);
      gl.uniform1f(u.uBumpScale, P.bumpScale);
      gl.uniform1i(u.uBumpLayers, P.bumpLayers);
      gl.uniform1f(u.uBumpLacunarity, P.bumpLacunarity);
      gl.uniform1f(u.uBumpGain, P.bumpGain);
      gl.uniform1f(u.uBumpSpeed, P.bumpSpeed);
      gl.uniform1f(u.uWaveLen, P.waveLen);
      gl.uniform1f(u.uWaveSpeed, P.waveSpeed);
      gl.uniform1f(u.uWaveDir, (P.waveDir * Math.PI) / 180);
      gl.uniform1f(u.uWaveSpread, (P.waveSpread * Math.PI) / 180);
      gl.uniform1i(u.uWaveCount, P.waveCount);
      gl.uniform1f(u.uWaveFalloff, P.waveFalloff);
      if (pass.wire) drawWire(water);
      else if (P.evalMode === 'face') { const f = flatWater(); gl.bindVertexArray(f.vao); gl.drawArrays(gl.TRIANGLES, 0, f.count); }
      else { gl.bindVertexArray(water.vao); gl.drawElements(gl.TRIANGLES, water.count, gl.UNSIGNED_INT, 0); }
    }

    const { u } = meshProg;
    gl.useProgram(meshProg.p);
    setShared(u, pass);
    setMaterial(u, { ambient: P.ambientColor, ka: P.ka, diffuse: P.diffuseColor, kd: P.kd,
      specular: P.specularColor, ks: P.ks, shininess: P.shininess,
      roughness: P.roughness, metalness: P.metalness });
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniformMatrix4fv(u.uObjNorm, false, objNorm);
    gl.uniform1i(u.uMarble, P.material === 'marble');
    gl.uniform1i(u.uAmbientTex, P.material === 'marble');
    gl.uniform3fv(u.uVeinColor, col(P.veinColor));
    gl.uniform1f(u.uVeinScale, P.veinScale);
    gl.uniform1f(u.uVeinTurbulence, P.veinTurbulence);
    gl.uniform1f(u.uVeinSharpness, P.veinSharpness);
    gl.uniform1f(u.uVeinAmount, P.veinAmount);
    gl.uniformMatrix3fv(u.uNormalMat, false, M.normalMatrix(model));   // translations don't change it
    // Indexed geometry through the mesh program: wire, per-face or smooth, once per tile.
    const drawTiled = (g, m) => {
      for (const tm of tiled(m)) {
        gl.uniformMatrix4fv(u.uModel, false, tm);
        if (pass.wire) drawWire(g);
        else if (P.evalMode === 'face') { const f = flatOf(g); gl.bindVertexArray(f.vao); gl.drawArrays(gl.TRIANGLES, 0, f.count); }
        else { gl.bindVertexArray(g.vao); gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_INT, 0); }
      }
    };
    drawTiled(mesh, model);

    if (P.propsOn) {
      gl.uniform1i(u.uMarble, false);
      gl.uniform1i(u.uAmbientTex, false);
      for (const p of PROPS) {
        const c = p.shape === 'box' ? P.propBoxColor : P.propSphereColor;
        setMaterial(u, { ambient: c, ka: P.propKa, diffuse: c, kd: P.propKd,
          specular: P.propSpecColor, ks: P.propKs, shininess: P.propShininess,
          roughness: P.propRoughness, metalness: P.propMetalness });
        const pm = propMatrix(p, groundY);
        gl.uniformMatrix4fv(u.uObjNorm, false, M.identity());
        gl.uniformMatrix3fv(u.uNormalMat, false, M.normalMatrix(pm));
        drawTiled(SHAPES[p.shape], pm);
      }
    }

    if (P.flyersOn) {
      gl.uniform1i(u.uMarble, false);
      gl.uniform1i(u.uAmbientTex, false);
      gl.uniformMatrix4fv(u.uObjNorm, false, M.identity());
      for (const f of FLYERS) {
        const c = P[f.color], fm = flyerMatrix(f, groundY);
        setMaterial(u, { ambient: c, ka: P.propKa, diffuse: c, kd: P.propKd,
          specular: P.propSpecColor, ks: P.propKs, shininess: P.propShininess,
          roughness: P.propRoughness, metalness: P.propMetalness });
        gl.uniformMatrix3fv(u.uNormalMat, false, M.normalMatrix(fm));
        drawTiled(SHAPES[f.shape], fm);
      }
    }

    if (P.bleedOn) {
      gl.uniform1i(u.uMarble, false);
      gl.uniform1i(u.uAmbientTex, false);
      gl.uniformMatrix4fv(u.uObjNorm, false, M.identity());
      for (const b of BLEED) {
        const c = P[b.color], bm = bleedMatrix(b, groundY);
        setMaterial(u, { ambient: c, ka: P.propKa, diffuse: c, kd: P.propKd,
          specular: P.propSpecColor, ks: P.propKs, shininess: P.propShininess,
          roughness: P.propRoughness, metalness: P.propMetalness });
        gl.uniformMatrix3fv(u.uNormalMat, false, M.normalMatrix(bm));
        drawTiled(SHAPES.box, bm);
      }
    }

    if (P.treeOn) {
      const tm = treeMatrix(groundY), nm = M.normalMatrix(tm);
      // Bark, through the mesh program.
      gl.uniform1i(u.uMarble, false);
      gl.uniform1i(u.uAmbientTex, false);
      setMaterial(u, { ambient: P.barkColor, ka: P.leafKa, diffuse: P.barkColor, kd: P.barkKd,
        specular: '#ffffff', ks: P.barkKs, shininess: P.barkShininess, roughness: P.barkRoughness, metalness: 0 });
      gl.uniformMatrix4fv(u.uObjNorm, false, M.identity());
      gl.uniformMatrix3fv(u.uNormalMat, false, nm);
      drawTiled(TREE.bark, tm);
      // Foliage cards, alpha-tested.
      const lu = leafProg.u;
      gl.useProgram(leafProg.p);
      setShared(lu, pass);
      setMaterial(lu, { ambient: '#ffffff', ka: P.leafKa, diffuse: P.leafColor, kd: P.leafKd,
        specular: P.leafSpecColor, ks: P.leafKs, shininess: P.leafShininess, roughness: P.leafRoughness, metalness: 0 });
      gl.uniform1i(lu.uAmbientTex, true);         // ambient tinted by the leaf texture
      gl.uniformMatrix3fv(lu.uNormalMat, false, nm);
      gl.uniform1i(lu.uLeafTex, LEAF_UNIT);
      gl.uniform1f(lu.uAlphaCut, P.leafAlphaCut);
      gl.uniform1f(lu.uLeafBend, P.leafBend);
      for (const ttm of tiled(tm)) {
        gl.uniformMatrix4fv(lu.uModel, false, ttm);
        gl.uniform3fv(lu.uCrown, M.transformPoint(ttm, ...TREE.crown));
        if (pass.wire) drawWire(TREE.leaves);
        else { gl.bindVertexArray(TREE.leaves.vao); gl.drawElements(gl.TRIANGLES, TREE.leaves.count, gl.UNSIGNED_INT, 0); }
      }
    }
    gl.bindVertexArray(null);

    const c = pass.clip;
    if (!pass.shadow && !pass.wire && P.showLight && c[0] * lp[0] + c[1] * lp[1] + c[2] * lp[2] + c[3] >= 0) {
      gl.useProgram(lightProg.p);
      gl.uniformMatrix4fv(lightProg.u.uViewProj, false, M.multiply(proj, pass.view));
      gl.uniform3fv(lightProg.u.uLightPos, lp);
      gl.uniform1f(lightProg.u.uSize, 12 * dpr);
      gl.uniform3fv(lightProg.u.uColor, hex(P.lightColor));
      gl.bindVertexArray(lightVAO);
      gl.drawArrays(gl.POINTS, 0, 1);
      gl.bindVertexArray(null);
    }
  };

  // ---------------------------------------------------- planar mirror, stencil reflection
  const noClip = [0, 0, 0, 1];
  if (P.mirrorOn) {
    const yaw = (P.mirrorYaw * Math.PI) / 180;
    const n = [Math.sin(yaw), 0, Math.cos(yaw)];          // reflective side faces +n
    const t = [Math.cos(yaw), 0, -Math.sin(yaw)];         // horizontal edge direction
    const hw = P.mirrorWidth / 2, hh = P.mirrorHeight / 2, fr = P.mirrorFrame;
    const C = [P.mirrorX, groundY + P.mirrorLift + fr + hh, P.mirrorZ];
    const d = M.dot(n, C);                                // plane: dot(n, x) = d
    const vp = M.multiply(proj, view);
    const front = M.dot(n, eye) - d > 0;                  // seeing the reflective side?

    if (front) {
      // 1. Mark the mirror's visible pixels in the stencil buffer (no color, no depth).
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(gl.ALWAYS, 1, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      gl.colorMask(false, false, false, false); gl.depthMask(false);
      drawQuad(vp, C, t, hw, hh, [0, 0, 0, 1]);
      gl.colorMask(true, true, true, true); gl.depthMask(true);

      // 2. Draw the scene reflected across the mirror plane, only where stencil == 1.
      //    view * R mirrors the geometry; the eye is mirrored too so view-dependent
      //    (specular) terms match what the mirror sees. Everything on the back side
      //    of the plane is clipped, or it would poke through in front of the glass.
      gl.stencilFunc(gl.EQUAL, 1, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      const R = M.reflection(n, d);
      drawScene({ view: M.multiply(view, R), eye: M.transformPoint(R, ...eye), clip: [n[0], n[1], n[2], -d] });
      gl.disable(gl.STENCIL_TEST);

      // 3. Reset depth, then lay down the glass: it tints the reflection (multiply) and
      //    writes depth so objects behind the mirror are hidden in the normal pass.
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.DST_COLOR, gl.ZERO);
      const tint = hex(P.mirrorTint).map((v) => v * P.mirrorReflect);
      drawQuad(vp, C, t, hw, hh, [...tint, 1]);
      gl.disable(gl.BLEND);
    }
    // Frame (and back panel), set slightly behind the glass.
    const back = 0.01;
    drawQuad(vp, [C[0] - n[0] * back, C[1], C[2] - n[2] * back], t, hw + fr, hh + fr, [...hex(P.mirrorFrameColor), 1]);
  }

  // 4. The normal scene.
  drawScene({ view, eye, clip: noClip });

  // ---------------------------------------------------- stencil shadow volumes (z-fail)
  if (P.shadows && P.shadowTech === 'volume') {
    // Casters: the model, plus every prop (each with its own volume, cached per light position).
    // Tiled copies share their object's volume: a translation doesn't change the light
    // direction in model space, so the cached index buffer is reused with each matrix.
    const casters = [[mesh, model], ...(P.propsOn ? PROPS.map((p) => [p, propMatrix(p, groundY)]) : []),
      ...(P.flyersOn ? FLYERS.map((f) => [f, flyerMatrix(f, groundY)]) : []),
      ...(P.bleedOn ? BLEED.map((b) => [b, bleedMatrix(b, groundY)]) : []),
      ...(P.treeOn ? [[TREE.shadowObj, treeMatrix(groundY)]] : [])]
      .flatMap(([obj, m]) => { const sv = updateShadowVolume(obj, m, ld); return tiled(m).map((tm) => [sv, tm]); });
    if (P.treeOn) { const tm = treeMatrix(groundY), lv = updateLeafVolume(tm, ld); for (const ttm of tiled(tm)) casters.push([lv, ttm]); }
    const drawVolume = (color) => {
      gl.useProgram(shadowProg.p);
      gl.uniformMatrix4fv(shadowProg.u.uViewProj, false, M.multiply(proj, view));
      gl.uniform3fv(shadowProg.u.uLightDir, ld);
      gl.uniform1f(shadowProg.u.uExtrude, 200);  // far plane is 400, camera <= 80 away
      gl.uniform1f(shadowProg.u.uCapOffset, LEAF_CAP_OFFSET);
      gl.uniform1f(shadowProg.u.uZBias, 0);
      gl.uniform4fv(shadowProg.u.uColor, color);
      for (const [sv, m] of casters) {
        gl.uniformMatrix4fv(shadowProg.u.uModel, false, m);
        gl.bindVertexArray(sv.vao);
        gl.drawElements(gl.TRIANGLES, sv.count, gl.UNSIGNED_INT, 0);
      }
      gl.bindVertexArray(null);
    };
    // 1. Count volume surfaces *behind* each pixel's depth (z-fail / Carmack's reverse):
    //    back faces increment, front faces decrement. Non-zero = inside the shadow.
    //    Unlike z-pass this stays correct when the camera is inside a volume.
    gl.clear(gl.STENCIL_BUFFER_BIT);                // the mirror pass left its mask here
    gl.enable(gl.STENCIL_TEST);
    gl.stencilFunc(gl.ALWAYS, 0, 0xff);
    gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.INCR_WRAP, gl.KEEP);
    gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.DECR_WRAP, gl.KEEP);
    gl.colorMask(false, false, false, false); gl.depthMask(false);
    drawVolume([0, 0, 0, 0]);
    gl.colorMask(true, true, true, true);
    // 2. Re-shade the shadowed pixels with the ambient term only.
    gl.stencilFunc(gl.NOTEQUAL, 0, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    gl.depthFunc(gl.LEQUAL);
    drawScene({ view, eye, clip: noClip, shadow: true });
    gl.depthFunc(gl.LESS);
    gl.disable(gl.STENCIL_TEST);
    // Optional: show the volumes themselves, additively.
    if (P.showVolumes) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      drawVolume([0.12, 0.04, 0.0, 1]);
      gl.disable(gl.BLEND);
    }
    // Optional: the silhouette edges, on the casters' surface, depth-tested (pulled slightly
    // toward the camera so the surface they lie on doesn't hide them).
    if (P.showSilhouette) {
      gl.useProgram(shadowProg.p);
      gl.uniformMatrix4fv(shadowProg.u.uViewProj, false, M.multiply(proj, view));
      gl.uniform1f(shadowProg.u.uCapOffset, 0);
      gl.uniform1f(shadowProg.u.uZBias, 0.0004);
      gl.uniform4fv(shadowProg.u.uColor, [0.2, 1, 0.9, 1]);
      gl.depthFunc(gl.LEQUAL);
      for (const [sv, m] of casters) {
        gl.uniformMatrix4fv(shadowProg.u.uModel, false, m);
        gl.bindVertexArray(sv.lineVao);
        gl.drawElements(gl.LINES, sv.lineCount, gl.UNSIGNED_INT, 0);
      }
      gl.bindVertexArray(null);
      gl.depthFunc(gl.LESS);
    }
    gl.depthMask(true);
    let tri = 0, edges = 0;
    for (const [sv] of casters) { tri += sv.count / 3; edges += sv.lineCount / 2; }
    volumeStatsEl.textContent = `${Math.round(tri).toLocaleString()} volume triangles · ${Math.round(edges).toLocaleString()} silhouette edges`;
  }
  // Wireframe overlay: depth-tested against the scene, no depth writes.
  gl.disable(gl.POLYGON_OFFSET_FILL);
  if (P.wireframe) {
    gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
    drawScene({ view, eye, clip: noClip, wire: true });
    gl.depthFunc(gl.LESS); gl.depthMask(true);
  }
  drawCubeView(dpr);
  if (useShadowMap && P.showShadowMap) drawShadowMapView(dpr, h);
  gl.viewport(0, 0, w, h);
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ UI
const panel = document.getElementById('panel');
const syncers = [];
function syncUI(keys) { for (const s of syncers) if (!keys || keys.includes(s.key)) s.fn(); }

let group = null; // predicate: rows being created are shown only while it returns true
const groupRows = [];
function showGroups() { for (const [r, g] of groupRows) r.style.display = g() ? '' : 'none'; }
function section(title) { const h = document.createElement('h2'); h.textContent = title; panel.append(h); }
function row(label, cls = '') {
  const r = document.createElement('div'); r.className = `row ${cls}`;
  const l = document.createElement('label'); l.textContent = label; l.title = label;
  r.append(l); panel.append(r);
  if (group) groupRows.push([r, group]);
  return r;
}
function slider(label, key, min, max, step) {
  const r = row(label);
  const i = Object.assign(document.createElement('input'), { type: 'range', min, max, step });
  const o = document.createElement('output');
  const digits = step >= 1 ? 0 : String(step).split('.')[1].length;
  i.addEventListener('input', () => { P[key] = +i.value; o.textContent = P[key].toFixed(digits); });
  r.append(i, o);
  syncers.push({ key, fn: () => { i.value = P[key]; o.textContent = (+P[key]).toFixed(digits); } });
}
function color(label, key) {
  const r = row(label);
  const i = Object.assign(document.createElement('input'), { type: 'color' });
  i.addEventListener('input', () => (P[key] = i.value));
  r.append(i, document.createElement('span'));
  syncers.push({ key, fn: () => (i.value = P[key]) });
}
function check(label, key) {
  const r = row(label, 'check');
  const i = Object.assign(document.createElement('input'), { type: 'checkbox' });
  i.addEventListener('change', () => { P[key] = i.checked; showGroups(); });
  r.append(i);
  syncers.push({ key, fn: () => (i.checked = P[key]) });
}
function select(label, key, options, parse = (v) => v) {
  const r = row(label, 'check');
  const s = document.createElement('select');
  for (const [v, t] of Object.entries(options)) s.append(new Option(t, v));
  s.addEventListener('change', () => (P[key] = parse(s.value)));
  r.append(s);
  syncers.push({ key, fn: () => (s.value = String(P[key])) });
  return s;
}
function buttons(list) {
  const d = document.createElement('div'); d.className = 'btns';
  for (const [t, fn] of list) { const b = document.createElement('button'); b.textContent = t; b.onclick = fn; d.append(b); }
  panel.append(d);
}

section('Model');
const assetSelect = select('Asset', 'asset', Object.fromEntries(Object.entries(ASSETS).map(([k, a]) => [k, a.name])));
assetSelect.addEventListener('change', () => loadAsset(P.asset));
buttons([['Load file…', () => fileInput.click()]]);

section('Shading model');
select('Model', 'shadingModel', MODEL_OPTIONS);
check('Split compare', 'split');
select('Split left', 'splitLeft', MODEL_OPTIONS);
select('Split right', 'splitRight', MODEL_OPTIONS);
slider('Split position', 'splitPos', 0, 1, 0.01);
select('Evaluate', 'evalMode', { fragment: 'Per fragment (Phong shading)', vertex: 'Per vertex (Gouraud)', face: 'Per face (flat)' });
check('Blinn exp ×4', 'blinnMatch');

section('Material');
buttons(Object.entries(PRESETS).map(([name, p]) => [name, () => { Object.assign(P, { material: 'solid' }, p); syncUI(); }]));
select('Surface', 'material', { solid: 'Solid color', marble: 'Marble' }).addEventListener('change', showGroups);
slider('Ambient ka', 'ka', 0, 1, 0.01);
color('Ambient color', 'ambientColor');
slider('Diffuse kd', 'kd', 0, 1.5, 0.01);
color('Diffuse color', 'diffuseColor');
slider('Specular ks', 'ks', 0, 2, 0.01);
color('Specular color', 'specularColor');
slider('Shininess n', 'shininess', 1, 512, 1);
slider('GGX roughness', 'roughness', 0, 1, 0.01);
slider('GGX metalness', 'metalness', 0, 1, 0.01);
check('GGX masking G', 'ggxMasking');
check('GGX Oren-Nayar', 'orenNayar');
group = () => P.material === 'marble';
color('Vein color', 'veinColor');
slider('Vein scale', 'veinScale', 0.2, 6, 0.01);
slider('Turbulence', 'veinTurbulence', 0, 8, 0.01);
slider('Vein sharpness', 'veinSharpness', 1, 40, 0.1);
slider('Vein contrast', 'veinAmount', 0, 1, 0.01);
group = null;

section('Light');
color('Color', 'lightColor');
slider('Intensity', 'lightIntensity', 0, 4, 0.01);
slider('Azimuth °', 'lightAzimuth', 0, 360, 1);
slider('Elevation °', 'lightElevation', -89, 89, 1);
check('Orbit light', 'lightOrbit');
slider('Orbit speed', 'lightSpeed', -180, 180, 1);
check('Show light', 'showLight');

section('Shadows');
check('Shadows', 'shadows');
select('Technique', 'shadowTech', { map: 'Shadow map', volume: 'Stencil volumes' }).addEventListener('change', showGroups);
group = () => P.shadowTech === 'volume';
select('Volumes from', 'volumeMode', { silhouette: 'Silhouette edges', triangles: 'Every triangle' });
const volumeStatsEl = document.createElement('span');
row('Volume', 'check').append(volumeStatsEl);
check('Show volumes', 'showVolumes');
check('Show silhouette edges', 'showSilhouette');
group = () => P.shadowTech === 'map';
select('Projection', 'shadowProj', { ortho: 'Orthographic', psm: 'PSM (perspective)', lispsm: 'LiSPSM (light space persp.)' })
  .addEventListener('change', showGroups);
group = () => P.shadowTech === 'map' && P.shadowProj === 'lispsm';
slider('LiSPSM n ×', 'lispsmN', 0.05, 5, 0.01);
group = () => P.shadowTech === 'map' && P.shadowProj === 'psm';
slider('PSM near ×R', 'psmNear', 0.05, 3, 0.01);
group = () => P.shadowTech === 'map';
check('Cascades (CSM)', 'shadowCascades');
group = () => P.shadowTech === 'map' && P.shadowCascades;
slider('Cascade count', 'cascadeCount', 2, 4, 1);
slider('Split λ (uni→log)', 'cascadeLambda', 0, 1, 0.01);
check('Show cascades', 'showCascades');
group = () => P.shadowTech === 'map' && P.shadowProj === 'ortho';
check('Snap texels (ortho)', 'shadowSnap');
const stableOrtho = () => P.shadowProj === 'ortho' && P.shadowSnap;
group = () => P.shadowTech === 'map' && (P.shadowCascades || stableOrtho());
slider('Shadow distance', 'cascadeFar', 2, 200, 0.5);
group = () => P.shadowTech === 'map' && P.shadowProj === 'ortho' && !P.shadowCascades && !stableOrtho();
check('Focus frustum∩scene', 'shadowFocus');
group = () => P.shadowTech === 'map';
const shadowModeEl = document.createElement('span');
row('Active', 'check').append(shadowModeEl);
select('Resolution', 'shadowRes', { 256: '256²', 512: '512²', 1024: '1024²', 2048: '2048²' }, Number);
slider('Depth bias', 'shadowBias', 0, 0.2, 0.001);
slider('Normal bias', 'shadowNormalBias', 0, 0.1, 0.001);
select('Filtering', 'shadowFilter', { nearest: 'None (nearest)', bilinear: 'Hardware bilinear', pcf: 'PCF', vsm: 'Variance (VSM)', evsm: 'Exponential variance (EVSM)' })
  .addEventListener('change', showGroups);
group = () => P.shadowTech === 'map' && P.shadowFilter === 'pcf';
select('PCF sampling', 'pcfMode', { grid: 'Regular grid', gauss: 'Gaussian-weighted grid', poisson: 'Poisson disk', rotated: 'Poisson, rotated per pixel', dither4: 'PCF 4×4/4 (dithered)', uniform: 'Uniform, white-noise rotated' })
  .addEventListener('change', showGroups);
slider('PCF width', 'shadowSoftness', 0, 0.3, 0.001);
group = () => P.shadowTech === 'map' && P.shadowFilter === 'pcf' && (P.pcfMode === 'grid' || P.pcfMode === 'gauss');
slider('PCF radius', 'shadowPcf', 0, 3, 1);
group = () => P.shadowTech === 'map' && P.shadowFilter === 'pcf' && P.pcfMode === 'gauss';
slider('Gaussian sigma', 'pcfSigma', 0.1, 2, 0.01);
group = () => P.shadowTech === 'map' && P.shadowFilter === 'pcf' && ['poisson', 'rotated', 'uniform'].includes(P.pcfMode);
slider('Disk taps', 'pcfTaps', 1, 16, 1);
group = () => P.shadowTech === 'map' && P.shadowFilter === 'pcf';
check('Contact hardening (PCSS)', 'pcssOn');
group = () => P.shadowTech === 'map' && P.shadowFilter === 'pcf' && P.pcssOn;
slider('Light size °', 'pcssLightSize', 0.05, 10, 0.05);
slider('Blocker search', 'pcssSearch', 0.01, 1, 0.01);
slider('Search taps', 'pcssTaps', 1, 16, 1);
group = () => P.shadowTech === 'map' && (P.shadowFilter === 'vsm' || P.shadowFilter === 'evsm');
slider('VSM blur', 'vsmBlur', 0, 16, 1);
slider('Min variance', 'vsmMinVariance', 0, 0.0005, 0.000001);
slider('Bleed reduction', 'vsmBleed', 0, 0.95, 0.01);
group = () => P.shadowTech === 'map' && P.shadowFilter === 'evsm';
slider('EVSM exponent +', 'evsmPos', 1, 42, 0.1);
slider('EVSM exponent −', 'evsmNeg', 1, 42, 0.1);
group = () => P.shadowTech === 'map';
check('Show shadow map', 'showShadowMap');
slider('Map size px', 'shadowMapTile', 64, 512, 1);
group = null;

section('Sky');
check('CIE clear sky', 'skyOn');
color('Zenith tint', 'skyZenith');
color('Horizon tint', 'skyHorizon');
slider('Exposure', 'skyExposure', 0, 4, 0.01);
slider('Sun size °', 'skySunSize', 0, 10, 0.1);
check('Sky ambient (IBL)', 'irrOn');
slider('IBL strength', 'irrStrength', 0, 2, 0.01);
color('Ground bounce', 'skyGround');
select('Show cubemap', 'cubeView', { off: 'Off', irradiance: 'Irradiance (6 faces)', radiance: 'Sky radiance (6 faces)' });
slider('Cubemap exposure', 'cubeExposure', 0, 8, 0.01);
slider('Face size px', 'cubeTile', 32, 256, 1);

section('Ground');
check('Show ground', 'waterOn');
select('Surface', 'ground', { plane: 'Plane', water: 'Water', tiles: 'Bathroom tiles' }).addEventListener('change', showGroups);
slider('Level offset', 'waterOffset', -0.5, 0.8, 0.01);
slider('Extent', 'waterSize', 2, 20, 0.1);

group = () => P.ground === 'plane';
color('Color', 'planeColor');
slider('Ambient ka', 'planeKa', 0, 1, 0.01);
slider('Diffuse kd', 'planeKd', 0, 1.5, 0.01);
slider('Specular ks', 'planeKs', 0, 2, 0.01);
color('Specular color', 'planeSpecColor');
slider('Shininess n', 'planeShininess', 1, 1024, 1);
slider('GGX roughness', 'planeRoughness', 0, 1, 0.01);
slider('GGX metalness', 'planeMetalness', 0, 1, 0.01);

group = () => P.ground === 'tiles';
select('Pattern', 'tilePattern', { grid: 'Grid', checker: 'Checker', brick: 'Running bond' });
color('Tile color', 'tileColor');
color('Tile color 2', 'tileColor2');
color('Grout color', 'groutColor');
slider('Tile size', 'tileSize', 0.05, 1, 0.01);
slider('Grout width', 'groutWidth', 0, 0.05, 0.001);
slider('Edge bevel', 'tileBevel', 0, 0.1, 0.001);
slider('Tile variation', 'tileVariation', 0, 0.3, 0.01);
slider('Grout gloss', 'groutGloss', 0, 1, 0.01);
slider('Ambient ka', 'tileKa', 0, 1, 0.01);
slider('Diffuse kd', 'tileKd', 0, 1.5, 0.01);
slider('Specular ks', 'tileKs', 0, 2, 0.01);
color('Specular color', 'tileSpecColor');
slider('Shininess n', 'tileShininess', 1, 1024, 1);
slider('GGX roughness', 'tileRoughness', 0, 1, 0.01);
slider('GGX metalness', 'tileMetalness', 0, 1, 0.01);

group = () => P.ground === 'water';
color('Water color', 'waterColor');
slider('Ambient ka', 'waterKa', 0, 1, 0.01);
slider('Diffuse kd', 'waterKd', 0, 1.5, 0.01);
slider('Specular ks', 'waterKs', 0, 2, 0.01);
color('Specular color', 'waterSpecColor');
slider('Shininess n', 'waterShininess', 1, 1024, 1);
slider('GGX roughness', 'waterRoughness', 0, 1, 0.01);
slider('GGX metalness', 'waterMetalness', 0, 1, 0.01);
slider('Bump strength', 'bump', 0, 2, 0.01);
slider('Bump scale', 'bumpScale', 0.2, 20, 0.1);
slider('Bump layers', 'bumpLayers', 0, 8, 1);
slider('Layer scale ×', 'bumpLacunarity', 1.1, 4, 0.01);
slider('Layer gain', 'bumpGain', 0.1, 1.5, 0.01);
slider('Bump drift', 'bumpSpeed', 0, 1, 0.01);
slider('Swell height', 'waveHeight', 0, 0.2, 0.001);
slider('Wavelength', 'waveLen', 0.1, 4, 0.01);
slider('Wave speed', 'waveSpeed', 0, 3, 0.01);
slider('Direction °', 'waveDir', 0, 360, 1);
slider('Spread °', 'waveSpread', 0, 180, 1);
slider('Swell octaves', 'waveCount', 1, 12, 1);
slider('Octave falloff', 'waveFalloff', 0.2, 1, 0.01);
group = null;

section('Props');
check('Show props', 'propsOn');
slider('Spread', 'propSpread', 0.6, 2.5, 0.01);
color('Box color', 'propBoxColor');
color('Sphere color', 'propSphereColor');
slider('Ambient ka', 'propKa', 0, 1, 0.01);
slider('Diffuse kd', 'propKd', 0, 1.5, 0.01);
slider('Specular ks', 'propKs', 0, 2, 0.01);
color('Specular color', 'propSpecColor');
slider('Shininess n', 'propShininess', 1, 1024, 1);
slider('GGX roughness', 'propRoughness', 0, 1, 0.01);
slider('GGX metalness', 'propMetalness', 0, 1, 0.01);

section('Flying objects');
check('Show pyramid + torus', 'flyersOn');
slider('Height', 'flyerHeight', 0.6, 4, 0.01);
check('Animate', 'flyersAnimate');
slider('Spin speed °/s', 'flyerSpeed', 0, 360, 1);
color('Pyramid color', 'pyramidColor');
color('Torus color', 'torusColor');

section('VSM bleed planes');
check('Show two stacked planes', 'bleedOn');
buttons([['Set up VSM bleed view', () => {
  Object.assign(P, { bleedOn: true, shadows: true, shadowTech: 'map', shadowFilter: 'vsm', vsmBleed: 0 });
  syncUI(); showGroups();
}]]);
slider('Azimuth °', 'bleedAz', -180, 180, 1);
slider('Distance', 'bleedDist', 0, 5, 0.01);
slider('Lower height', 'bleedLowH', 0.03, 2, 0.01);
slider('Upper height', 'bleedHighH', 0.1, 5, 0.01);
slider('Lower size', 'bleedLowSize', 0.1, 2, 0.01);
slider('Upper size', 'bleedHighSize', 0.2, 4, 0.01);
slider('Lower yaw °', 'bleedLowYaw', 0, 90, 1);
color('Lower color', 'bleedLowColor');
color('Upper color', 'bleedHighColor');

section('Tree');
check('Show tree', 'treeOn');
group = () => P.treeOn;
slider('Azimuth °', 'treeAz', -180, 180, 1);
slider('Distance', 'treeDist', 0.5, 5, 0.01);
slider('Scale', 'treeScale', 0.3, 2, 0.01);
slider('Turn °', 'treeYaw', 0, 360, 1);
slider('Ambient ka', 'leafKa', 0, 1, 0.01);
color('Bark color', 'barkColor');
slider('Bark kd', 'barkKd', 0, 1.5, 0.01);
slider('Bark ks', 'barkKs', 0, 2, 0.01);
slider('Bark shininess', 'barkShininess', 1, 1024, 1);
slider('Bark roughness', 'barkRoughness', 0, 1, 0.01);
color('Leaf tint', 'leafColor');
slider('Leaf kd', 'leafKd', 0, 1.5, 0.01);
slider('Leaf ks', 'leafKs', 0, 2, 0.01);
color('Leaf spec color', 'leafSpecColor');
slider('Leaf shininess', 'leafShininess', 1, 1024, 1);
slider('Leaf roughness', 'leafRoughness', 0, 1, 0.01);
slider('Alpha cutoff', 'leafAlphaCut', 0.05, 0.95, 0.01);
slider('Crown normals', 'leafBend', 0, 1, 0.01);
group = null;

section('Tiling');
check('Tile objects', 'tileOn');
group = () => P.tileOn;
slider('Tiles X', 'tilesX', 1, 10, 1);
slider('Tiles Y', 'tilesY', 1, 10, 1);
slider('Spacing', 'tileSpacing', 2, 15, 0.1);
group = null;

section('Mirror');
check('Show mirror', 'mirrorOn');
slider('Position x', 'mirrorX', -4, 4, 0.01);
slider('Position z', 'mirrorZ', -4, 4, 0.01);
slider('Facing °', 'mirrorYaw', 0, 360, 1);
slider('Width', 'mirrorWidth', 0.2, 4, 0.01);
slider('Height', 'mirrorHeight', 0.2, 4, 0.01);
slider('Lift', 'mirrorLift', 0, 2, 0.01);
color('Tint', 'mirrorTint');
slider('Reflectivity', 'mirrorReflect', 0, 1, 0.01);
slider('Frame width', 'mirrorFrame', 0, 0.3, 0.005);
color('Frame color', 'mirrorFrameColor');

section('Terms & output');
check('Ambient', 'ambientOn');
check('Diffuse', 'diffuseOn');
check('Specular', 'specularOn');
check('Spec only if N·L>0', 'specOcclusion');
check('Two-sided', 'twoSided');
check('Gamma (sRGB)', 'gamma');
check('Wireframe', 'wireframe');
select('View', 'debug', { shaded: 'Shaded', normals: 'Normals', irradiance: 'Sky irradiance' });

section('Scene');
check('Free camera (WASD)', 'freeCam');
group = () => P.freeCam;
slider('Move speed', 'freeCamSpeed', 0.5, 20, 0.1);
group = null;
check('Auto-rotate', 'autoRotate');
slider('Rotate speed', 'rotateSpeed', -90, 90, 1);
select('Up axis', 'upAxis', { Y: 'Y-up', Z: 'Z-up' });
check('Turn 180°', 'flipZ');
slider('FOV °', 'fov', 15, 90, 1);
color('Background', 'bg');
buttons([
  ['Reset all', () => { Object.assign(P, structuredClone(DEFAULTS)); syncUI(); loadAsset(P.asset); }],
]);
syncers.push({ key: 'ground', fn: showGroups }, { key: 'material', fn: showGroups }, { key: 'shadowTech', fn: showGroups }, { key: 'shadowFilter', fn: showGroups }, { key: 'treeOn', fn: showGroups }, { key: 'shadowProj', fn: showGroups }, { key: 'tileOn', fn: showGroups }, { key: 'freeCam', fn: showGroups });
syncUI();

// ------------------------------------------------------------------ loading
const fileInput = Object.assign(document.createElement('input'), { type: 'file', accept: '.glb,.obj,.stl' });
fileInput.addEventListener('change', () => fileInput.files[0] && loadFile(fileInput.files[0]));

const cache = new Map(); // asset id -> { data, url }
let loadToken = 0;

function showMesh(data, name, credit) {
  uploadMesh(data);
  status.innerHTML = `<b>${name}</b> · ${mesh.tris.toLocaleString()} triangles · ${mesh.verts.toLocaleString()} vertices`
    + (credit ? ` · ${credit}` : '');
}

async function loadAsset(id) {
  const token = ++loadToken, a = ASSETS[id] ?? cache.get(id)?.asset;
  status.textContent = `Loading ${a.name}…`;
  try {
    let entry = cache.get(id);
    if (!entry) {
      if (a.make) entry = { data: a.make() };
      else for (const url of a.urls) {
        const res = await fetch(url).catch(() => null);
        if (!res?.ok) continue;
        entry = { data: await loadMesh(url, await res.arrayBuffer()), url };
        break;
      }
      if (!entry) throw new Error(`none of ${a.urls.join(', ')} found`);
      cache.set(id, entry);
    }
    if (token !== loadToken) return; // a newer selection won
    showMesh(entry.data, a.name, a.credit?.(entry.url));
  } catch (e) {
    if (token === loadToken) status.textContent = `Failed to load ${a.name}: ${e.message}`;
    console.error(e);
  }
}

// A user file becomes the "custom" asset entry in the picker.
async function loadFile(file) {
  try {
    status.textContent = `Loading ${file.name}…`;
    const data = await loadMesh(file.name, await file.arrayBuffer());
    cache.set('custom', { data, asset: { name: file.name } });
    let opt = [...assetSelect.options].find((o) => o.value === 'custom');
    if (!opt) assetSelect.append((opt = new Option('', 'custom')));
    opt.textContent = `File: ${file.name}`;
    P.asset = 'custom'; syncUI(['asset']);
    loadAsset('custom');
  } catch (e) { status.textContent = `Failed to load ${file.name}: ${e.message}`; console.error(e); }
}

addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
addEventListener('drop', (e) => {
  e.preventDefault(); document.body.classList.remove('dragging');
  const f = e.dataTransfer.files[0]; if (f) loadFile(f);
});

loadAsset(P.asset);
requestAnimationFrame(frame);
