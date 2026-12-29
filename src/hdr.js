import * as THREE from 'three';

const PACK_VERTEX_SHADER = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const PACK_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
precision highp int;

uniform sampler2D tHdr;
uniform vec2 uSize;

out vec4 fragColor;

const float RGB9E5_MAX = 65408.0;
const float RGB9E5_EPS = 0.00000005960464477539; // exp2(-24.0)

uvec4 encodeRgb9e5Bytes(vec3 rgb) {
  vec3 c = vec3(
    rgb.r > 0.0 ? min(rgb.r, RGB9E5_MAX) : 0.0,
    rgb.g > 0.0 ? min(rgb.g, RGB9E5_MAX) : 0.0,
    rgb.b > 0.0 ? min(rgb.b, RGB9E5_MAX) : 0.0
  );
  float maxC = max(c.r, max(c.g, c.b));
  if (maxC <= 0.0) {
    return uvec4(0u);
  }

  int expShared = max(0, int(floor(log2(max(maxC, RGB9E5_EPS)))) + 16);
  float denom = exp2(float(expShared - 15 - 9));
  int maxM = int(floor(maxC / denom + 0.5));
  if (maxM >= 512) {
    expShared += 1;
    denom *= 2.0;
  }
  if (expShared > 31) {
    expShared = 31;
    denom = exp2(float(31 - 15 - 9));
  }

  uint r = uint(clamp(int(floor(c.r / denom + 0.5)), 0, 511));
  uint g = uint(clamp(int(floor(c.g / denom + 0.5)), 0, 511));
  uint b = uint(clamp(int(floor(c.b / denom + 0.5)), 0, 511));
  uint e = uint(expShared);

  uint word = r | (g << 9u) | (b << 18u) | (e << 27u);
  return uvec4(
    word & 0xffu,
    (word >> 8u) & 0xffu,
    (word >> 16u) & 0xffu,
    (word >> 24u) & 0xffu
  );
}

void main() {
  ivec2 sz = max(ivec2(uSize + 0.5), ivec2(1));
  int x = clamp(int(gl_FragCoord.x), 0, sz.x - 1);
  int yFull = int(gl_FragCoord.y);
  bool isHighBand = yFull >= sz.y;
  int y = clamp(isHighBand ? (yFull - sz.y) : yFull, 0, sz.y - 1);

  vec4 hdr = texelFetch(tHdr, ivec2(x, y), 0);
  uvec4 bytes = encodeRgb9e5Bytes(hdr.rgb);

  if (!isHighBand) {
    // Bottom band in GL (rows H..2H-1 in WebGPU texture): RGB9E5 bytes 0..2, alpha=1 (opaque).
    fragColor = vec4(float(bytes.r), float(bytes.g), float(bytes.b), 255.0) / 255.0;
  } else {
    // Top band in GL (rows 0..H-1 in WebGPU texture): RGB9E5 byte 3 + 16-bit alpha, alpha=1 (opaque).
    float alphaClamped = clamp(hdr.a, 0.0, 1.0);
    uint a16 = uint(round(alphaClamped * 65535.0));
    uint aHi = (a16 >> 8u) & 0xffu;
    uint aLo = a16 & 0xffu;
    fragColor = vec4(float(bytes.a), float(aHi), float(aLo), 255.0) / 255.0;
  }
}
`;

const PRESENT_WGSL = /* wgsl */ `
struct Params {
  size: vec2<u32>,
  exposure: f32,
  contrast: f32,
  saturate: f32,
  highlightBoost: f32,
  _pad0: f32,
  _pad1: f32,
};

@group(0) @binding(0) var packedTex: texture_2d<f32>;
@group(0) @binding(1) var<uniform> params: Params;

@vertex
fn vs(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4<f32> {
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  return vec4<f32>(pos[vid], 0.0, 1.0);
}

fn byteFromUnorm(v: f32) -> u32 {
  return u32(round(clamp(v, 0.0, 1.0) * 255.0));
}

fn decodeRgb9e5(b0: u32, b1: u32, b2: u32, b3: u32) -> vec3<f32> {
  let word = b0 | (b1 << 8u) | (b2 << 16u) | (b3 << 24u);
  let r = f32(word & 0x1ffu);
  let g = f32((word >> 9u) & 0x1ffu);
  let b = f32((word >> 18u) & 0x1ffu);
  let e = i32((word >> 27u) & 0x1fu);
  let scale = exp2(f32(e - 15 - 9));
  return vec3<f32>(r, g, b) * scale;
}

fn linearToPerceptual(c: vec3<f32>) -> vec3<f32> {
  let pos = max(c, vec3<f32>(0.0));
  return select(vec3<f32>(0.0), pow(max(pos, vec3<f32>(1e-7)), vec3<f32>(1.0 / 2.2)), pos > vec3<f32>(0.0));
}

fn perceptualToLinear(c: vec3<f32>) -> vec3<f32> {
  let pos = max(c, vec3<f32>(0.0));
  return select(vec3<f32>(0.0), pow(max(pos, vec3<f32>(1e-7)), vec3<f32>(2.2)), pos > vec3<f32>(0.0));
}

@fragment
fn fs(@builtin(position) fragPos: vec4<f32>) -> @location(0) vec4<f32> {
  let px = clamp(i32(fragPos.x), 0, i32(params.size.x) - 1);
  let py = clamp(i32(fragPos.y), 0, i32(params.size.y) - 1);
  let h = i32(params.size.y);

  // Top band (py) has byte 3 + 16-bit alpha; bottom band (py + h) has bytes 0..2.
  let hi = textureLoad(packedTex, vec2<i32>(px, py), 0);
  let lo = textureLoad(packedTex, vec2<i32>(px, py + h), 0);

  let b0 = byteFromUnorm(lo.r);
  let b1 = byteFromUnorm(lo.g);
  let b2 = byteFromUnorm(lo.b);
  let b3 = byteFromUnorm(hi.r);
  let aHi = byteFromUnorm(hi.g);
  let aLo = byteFromUnorm(hi.b);

  let a = f32((aHi << 8u) | aLo) / 65535.0;
  if (a <= 1e-5) {
    return vec4<f32>(0.0);
  }

  let rawPremul = decodeRgb9e5(b0, b1, b2, b3);
  let unpremul = max(rawPremul / a, vec3<f32>(0.0)) * params.exposure;

  // Apply contrast and saturation in extended sRGB (matching CSS filter on SDR canvas)
  // without clamping > 1.0 HDR peaks.
  var s = linearToPerceptual(unpremul);
  s = max((s - 0.5) * params.contrast + 0.5, vec3<f32>(0.0));
  let luma = dot(s, vec3<f32>(0.2126, 0.7152, 0.0722));
  s = max(mix(vec3<f32>(luma), s, params.saturate), vec3<f32>(0.0));

  // Optional extra boost strictly above SDR white (1.0) in linear light.
  if (params.highlightBoost != 1.0) {
    var lin = perceptualToLinear(s);
    let base = min(lin, vec3<f32>(1.0));
    let excess = max(lin - vec3<f32>(1.0), vec3<f32>(0.0));
    lin = base + excess * params.highlightBoost;
    s = linearToPerceptual(lin);
  }

  // WebGPU rgba16float with colorSpace: 'srgb' expects extended sRGB (gamma-encoded),
  // NOT linear — outputting linear causes double gamma (over-contrasted/crushed shadows).
  return vec4<f32>(s * a, a);
}
`;

export function parseHdrParams() {
  const params = new URLSearchParams(window.location.search);
  const hdrParam = params.get('hdr');
  const force = hdrParam === '1' || hdrParam === 'true' ? 'on' : hdrParam === '0' || hdrParam === 'false' ? 'off' : 'auto';
  const numParam = (name, fallback, min, max) => {
    const raw = params.get(name);
    if (raw == null || raw === '') return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  return {
    force,
    exposure: numParam('exposure', 1, 0.25, 4),
    highlightBoost: numParam('hdrBoost', 1, 0, 4),
  };
}

export function queryDisplayHdr() {
  if (typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(dynamic-range: high)').matches;
}

export async function createHdrPresenter(displayCanvas, options = {}) {
  const force = options.force ?? 'auto';
  const displaySupportsHdr = queryDisplayHdr();

  if (force === 'off') {
    return { ok: false, reason: 'disabled-by-param', displaySupportsHdr };
  }

  if (force === 'auto' && !displaySupportsHdr) {
    return { ok: false, reason: 'sdr-display', displaySupportsHdr };
  }

  if (!navigator.gpu) {
    return { ok: false, reason: 'no-webgpu', displaySupportsHdr };
  }

  let adapter;
  let device;
  try {
    adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
      return { ok: false, reason: 'no-gpu-adapter', displaySupportsHdr };
    }
    device = await adapter.requestDevice();
  } catch (error) {
    console.warn('HDR WebGPU init failed:', error);
    return { ok: false, reason: 'gpu-device-error', displaySupportsHdr };
  }

  const context = displayCanvas.getContext('webgpu');
  if (!context) {
    device.destroy();
    return { ok: false, reason: 'no-webgpu-context', displaySupportsHdr, canvasTainted: false };
  }

  try {
    context.configure({
      device,
      format: 'rgba16float',
      alphaMode: 'premultiplied',
      colorSpace: 'srgb',
      toneMapping: { mode: 'extended' },
    });
  } catch (error) {
    console.warn('HDR WebGPU extended toneMapping unsupported:', error);
    device.destroy();
    return { ok: false, reason: 'no-extended-tonemapping', displaySupportsHdr, canvasTainted: true };
  }

  const shaderModule = device.createShaderModule({ code: PRESENT_WGSL });
  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {
      module: shaderModule,
      entryPoint: 'vs',
    },
    fragment: {
      module: shaderModule,
      entryPoint: 'fs',
      targets: [{ format: 'rgba16float' }],
    },
    primitive: { topology: 'triangle-list' },
  });

  const paramsBuffer = device.createBuffer({
    size: 32,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const state = {
    width: 0,
    height: 0,
    exposure: options.exposure ?? 1,
    contrast: options.contrast ?? 1.15,
    saturate: options.saturate ?? 1.04,
    highlightBoost: options.highlightBoost ?? 1,
    maxTextureSize: device.limits.maxTextureDimension2D || 4096,
  };

  let packedTex = null;
  let bindGroup = null;
  let lost = false;

  device.lost.then((info) => {
    lost = true;
    console.warn('WebGPU device lost:', info.reason, info.message);
  });

  function writeParams() {
    const data = new ArrayBuffer(32);
    const u32 = new Uint32Array(data);
    const f32 = new Float32Array(data);
    u32[0] = state.width;
    u32[1] = state.height;
    f32[2] = state.exposure;
    f32[3] = state.contrast;
    f32[4] = state.saturate;
    f32[5] = state.highlightBoost;
    f32[6] = 0;
    f32[7] = 0;
    device.queue.writeBuffer(paramsBuffer, 0, data);
  }

  function resize(width, height) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === state.width && h === state.height && packedTex) return true;
    if (w > state.maxTextureSize || h * 2 > state.maxTextureSize) {
      return false;
    }

    state.width = w;
    state.height = h;
    displayCanvas.width = w;
    displayCanvas.height = h;

    packedTex?.destroy();
    packedTex = device.createTexture({
      size: [w, h * 2, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });

    bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: packedTex.createView() },
        { binding: 1, resource: { buffer: paramsBuffer } },
      ],
    });

    writeParams();
    return true;
  }

  function present(sourceCanvas) {
    if (lost || !packedTex || !bindGroup) return;

    device.queue.copyExternalImageToTexture(
      { source: sourceCanvas, flipY: false },
      { texture: packedTex, colorSpace: 'srgb', premultipliedAlpha: false },
      [state.width, state.height * 2],
    );

    const encoder = device.createCommandEncoder();
    const view = context.getCurrentTexture().createView();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view,
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });

    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.draw(3);
    pass.end();

    device.queue.submit([encoder.finish()]);
  }

  function setTuning({ exposure, contrast, saturate, highlightBoost } = {}) {
    if (typeof exposure === 'number' && Number.isFinite(exposure)) state.exposure = exposure;
    if (typeof contrast === 'number' && Number.isFinite(contrast)) state.contrast = contrast;
    if (typeof saturate === 'number' && Number.isFinite(saturate)) state.saturate = saturate;
    if (typeof highlightBoost === 'number' && Number.isFinite(highlightBoost)) state.highlightBoost = highlightBoost;
    writeParams();
  }

  function dispose() {
    packedTex?.destroy();
    paramsBuffer.destroy();
    device.destroy();
  }

  return {
    ok: true,
    reason: force === 'on' ? 'forced-on' : 'extended-hdr',
    displaySupportsHdr,
    maxTextureSize: state.maxTextureSize,
    getTuning: () => ({
      exposure: state.exposure,
      contrast: state.contrast,
      saturate: state.saturate,
      highlightBoost: state.highlightBoost,
    }),
    setTuning,
    resize,
    present,
    dispose,
  };
}

export function createHdrPacker(renderer) {
  const gl = renderer.getContext();
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const canRenderHalfFloat =
    isWebGL2 &&
    Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  if (!canRenderHalfFloat) {
    return null;
  }

  const maxTexSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;

  const packScene = new THREE.Scene();
  const packCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const packUniforms = {
    tHdr: { value: null },
    uSize: { value: new THREE.Vector2(1, 1) },
  };
  const packMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: PACK_VERTEX_SHADER,
    fragmentShader: PACK_FRAGMENT_SHADER,
    uniforms: packUniforms,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), packMaterial);
  quad.frustumCulled = false;
  packScene.add(quad);

  let target = null;
  let width = 0;
  let height = 0;

  function resize(w, h) {
    const nextW = Math.max(1, Math.floor(w));
    const nextH = Math.max(1, Math.floor(h));
    if (nextW > maxTexSize || nextH * 2 > maxTexSize) {
      return false;
    }
    if (nextW === width && nextH === height && target) {
      return true;
    }
    width = nextW;
    height = nextH;

    target?.dispose();
    target = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      colorSpace: THREE.LinearSRGBColorSpace,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    packUniforms.tHdr.value = target.texture;
    packUniforms.uSize.value.set(width, height);
    return true;
  }

  function renderAndPack(scene, camera) {
    if (!target) return;

    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);

    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, width, height * 2);
    renderer.setScissor(0, 0, width, height * 2);
    renderer.setScissorTest(false);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, false, false);
    renderer.render(packScene, packCamera);
  }

  function readStats() {
    if (!target) return null;
    const sampleW = Math.min(width, 256);
    const sampleH = Math.min(height, 256);
    const x0 = Math.floor((width - sampleW) / 2);
    const y0 = Math.floor((height - sampleH) / 2);
    const buf = new Uint16Array(sampleW * sampleH * 4);
    renderer.readRenderTargetPixels(target, x0, y0, sampleW, sampleH, buf);

    let maxLinear = 0;
    let pixelsOver1 = 0;
    let pixelsOver15 = 0;
    let pixelsOver2 = 0;
    let visiblePixels = 0;
    for (let i = 0; i < buf.length; i += 4) {
      const a = THREE.DataUtils.fromHalfFloat(buf[i + 3]);
      if (a < 0.05) continue;
      visiblePixels++;
      const r = THREE.DataUtils.fromHalfFloat(buf[i]) / a;
      const g = THREE.DataUtils.fromHalfFloat(buf[i + 1]) / a;
      const b = THREE.DataUtils.fromHalfFloat(buf[i + 2]) / a;
      const peak = Math.max(r, g, b);
      if (peak > maxLinear) maxLinear = peak;
      if (peak > 1.0) pixelsOver1++;
      if (peak > 1.5) pixelsOver15++;
      if (peak > 2.0) pixelsOver2++;
    }
    return {
      sampleSize: [sampleW, sampleH],
      visiblePixels,
      maxLinear: Number(maxLinear.toFixed(4)),
      maxSrgbApprox: Number(Math.pow(Math.max(0, maxLinear), 1 / 2.2).toFixed(4)),
      pixelsOver1,
      pixelsOver15,
      pixelsOver2,
      pctOver1: visiblePixels ? Number(((pixelsOver1 / visiblePixels) * 100).toFixed(2)) : 0,
    };
  }

  function dispose() {
    target?.dispose();
    quad.geometry.dispose();
    packMaterial.dispose();
  }

  return {
    maxTextureSize: maxTexSize,
    get target() {
      return target;
    },
    resize,
    renderAndPack,
    readStats,
    dispose,
  };
}
