// Projected film: the frame weaves in the gate and flickers, the stock adds
// grain and a warm veil, and the print carries scratches and dust. The 8 mm
// and 16 mm kinds are this source with their own defaults.
// amount (0..100) mixes the look with the clean frame.

fn film_luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.299, 0.587, 0.114));
}

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let res = max(ctx.resolution, vec2f(1.0));
  let f = f32(ctx.frame);
  // Gate weave: a slow wander of the whole frame, a few pixels at most.
  let wander = vec2f(noise(vec3f(ctx.time_s * 3.0, 0.0, 1.0)), noise(vec3f(0.0, ctx.time_s * 3.0, 2.0))) - vec2f(0.5);
  let wuv = uv + wander * p.weave / 100.0 * vec2f(4.0, 8.0) / res;
  let s = src(wuv);
  var rgb = s.rgb;
  // Flicker: the lamp's brightness changes from frame to frame.
  rgb = rgb * (1.0 + (hash(vec3f(f, 1.0, 1.0)) - 0.5) * 0.16 * p.flicker / 100.0);
  // Veil: lifted, warm blacks and softened colour.
  let fade = p.fade / 100.0;
  rgb = mix(rgb, mix(vec3f(film_luma(rgb)), rgb, 0.7) * vec3f(1.0, 0.93, 0.8) * 0.85 + vec3f(0.09, 0.07, 0.05), fade);
  // Grain: value noise at the stock's grain size, new every frame.
  let g = noise(vec3f(uv * res / max(p.grain_size, 0.5), f * 7.0)) - 0.5;
  rgb = rgb + vec3f(g * 0.4 * p.grain / 100.0);
  // Scratches: on some frames a thin bright line runs down the print.
  let sc = p.scratches / 100.0;
  let sx = hash(vec3f(f, 2.0, 0.0));
  let line = 1.0 - smoothstep(0.0, 1.2, abs(uv.x - sx) * res.x);
  let on = step(1.0 - 0.5 * sc, hash(vec3f(f, 3.0, 0.0)));
  // Dust: rare dark specks a few pixels wide.
  let dust = step(1.0 - 0.0015 * sc, hash(vec3f(floor(uv * res / 3.0), f)));
  rgb = rgb + vec3f(line * on * 0.35 * sc) - vec3f(dust * 0.6);
  // The lens and the gate darken the corners, measured on the short side.
  let d = length((uv - vec2f(0.5)) * res / min(res.x, res.y));
  rgb = rgb * (1.0 - smoothstep(0.35, 0.95, d) * p.vignette / 100.0);
  // The weave moves the layer's outline with its picture.
  let k = p.amount / 100.0;
  return vec4f(mix(color.rgb, clamp(rgb, vec3f(0.0), vec3f(1.0)), k), mix(color.a, s.a, k));
}
