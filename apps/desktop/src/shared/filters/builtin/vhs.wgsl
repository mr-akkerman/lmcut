// VHS: rows torn sideways by the tape's tracking, colour smeared to the right
// of the picture it belongs to, and the tape's noise and dropouts.
// amount (0..100) mixes the look with the clean frame.

fn vhs_luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.299, 0.587, 0.114));
}

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let res = max(ctx.resolution, vec2f(1.0));
  let t = ctx.time_s;
  let row = floor(uv.y * res.y / 2.0);
  // Bands of rows wander together; single rows jitter on their own.
  let band = noise(vec3f(1.0, uv.y * 10.0, t * 2.5)) - 0.5;
  let line = hash(vec3f(row, f32(ctx.frame), 2.0)) - 0.5;
  // A tracking bar rolls slowly up the frame and tears what it crosses.
  let bar = 1.0 - smoothstep(0.0, 0.03, abs(fract(uv.y + t * 0.05) - 0.9));
  let tear = p.tracking / 100.0;
  let shift = (band * 0.012 + line * 0.002 + bar * 0.02 * (hash(vec3f(row, t, 3.0)) - 0.3)) * tear;
  let su = vec2f(uv.x + shift, uv.y);
  let s = src(su);
  let luma = vhs_luma(s.rgb);
  // Chroma has a fraction of the luma's bandwidth: average it over a run of
  // pixels to the left, so colour lags behind edges.
  var chroma = vec3f(0.0);
  for (var i = 0; i < 6; i++) {
    chroma += src(vec2f(su.x - f32(i) * p.bleed / res.x, su.y)).rgb;
  }
  chroma = chroma / 6.0;
  var rgb = chroma - vec3f(vhs_luma(chroma)) + vec3f(luma);
  let n = p.noise / 100.0;
  let grain = (hash(vec3f(floor(uv * res / vec2f(2.0, 1.0)), f32(ctx.frame))) - 0.5) * 0.18 * n;
  // Dropouts: a rare row lights up in short white streaks.
  let drop = step(0.996, hash(vec3f(row, f32(ctx.frame), 5.0)))
    * step(0.5, hash(vec3f(floor(uv.x * res.x / 30.0), row, f32(ctx.frame))));
  rgb = rgb + vec3f(grain + drop * 0.7 * n + bar * 0.08 * tear);
  // Tape washes colour out and lifts the blacks a little.
  rgb = mix(vec3f(vhs_luma(rgb)), rgb, 0.8) * 0.94 + vec3f(0.03);
  // The tear moves the layer's outline with its picture.
  let k = p.amount / 100.0;
  return vec4f(mix(color.rgb, clamp(rgb, vec3f(0.0), vec3f(1.0)), k), mix(color.a, s.a, k));
}
