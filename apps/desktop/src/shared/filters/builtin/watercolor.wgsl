// Watercolour: pigment that bleeds and pools, a lighter wash with darker
// edges where it dried, on textured paper.
// amount (0..100) mixes the look with the clean frame.

fn wc_luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.299, 0.587, 0.114));
}

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let res = max(ctx.resolution, vec2f(1.0));
  let px = uv * res;
  // The pigment wanders: a smooth offset, fixed for this effect instance.
  let wander = vec2f(noise(vec3f(px / 45.0, 1.0)), noise(vec3f(px / 45.0, 2.0))) - vec2f(0.5);
  let c = uv + wander * p.bleed * 1.5 / res;
  // Pooled colour: eight samples on a ring around the wandered point.
  let r = p.bleed * 0.6 / res;
  let s0 = src(c);
  var near = s0.rgb;
  var alpha = s0.a;
  var far = vec3f(0.0);
  for (var i = 0; i < 8; i++) {
    let a = f32(i) * 0.7854;
    let d = vec2f(cos(a), sin(a));
    let s = src(c + d * r);
    near += s.rgb;
    alpha += s.a;
    far += src(c + d * r * 2.5).rgb;
  }
  near = near / 9.0;
  alpha = alpha / 9.0;
  far = far / 8.0;
  // A lighter, softer wash in a few soft levels.
  let wash = p.wash / 100.0;
  var rgb = mix(near, floor(near * 6.0 + vec3f(0.5)) / 6.0, 0.5);
  rgb = mix(rgb, vec3f(1.0), 0.18 * wash);
  rgb = mix(vec3f(wc_luma(rgb)), rgb, 1.0 - 0.2 * wash);
  // Pigment gathers where the wash dried: darker where the near pool is
  // darker than its wider surround.
  let rim = max(wc_luma(far) - wc_luma(near), 0.0);
  rgb = rgb * (1.0 - rim * 2.0 * p.edges / 100.0);
  // Paper: two scales of grain, fixed for this effect instance.
  let paper = noise(vec3f(px / 2.5, 3.0)) * 0.6 + noise(vec3f(px / 14.0, 4.0)) * 0.4;
  rgb = rgb * (1.0 - (paper - 0.5) * 0.2 * p.paper / 100.0);
  // The pigment bleeds past the layer's outline as it does inside it.
  let k = p.amount / 100.0;
  return vec4f(mix(color.rgb, clamp(rgb, vec3f(0.0), vec3f(1.0)), k), mix(color.a, alpha, k));
}
