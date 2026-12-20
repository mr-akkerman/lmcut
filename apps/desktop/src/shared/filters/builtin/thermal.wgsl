// Thermal camera: brightness read as heat and painted with an iron palette,
// black through purple, red and orange to white, a little soft like a
// thermal sensor's low resolution.
// amount (0..100) mixes the look with the clean frame.

fn thermal_ramp(x: f32) -> vec3f {
  let t = clamp(x, 0.0, 1.0) * 5.0;
  if (t < 1.0) { return mix(vec3f(0.0, 0.0, 0.05), vec3f(0.25, 0.0, 0.45), t); }
  if (t < 2.0) { return mix(vec3f(0.25, 0.0, 0.45), vec3f(0.8, 0.05, 0.25), t - 1.0); }
  if (t < 3.0) { return mix(vec3f(0.8, 0.05, 0.25), vec3f(1.0, 0.45, 0.0), t - 2.0); }
  if (t < 4.0) { return mix(vec3f(1.0, 0.45, 0.0), vec3f(1.0, 0.9, 0.2), t - 3.0); }
  return mix(vec3f(1.0, 0.9, 0.2), vec3f(1.0, 1.0, 1.0), t - 4.0);
}

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let res = max(ctx.resolution, vec2f(1.0));
  // A soft read: the pixel and its eight neighbours, `soft` pixels apart.
  let o = p.soft / res;
  var sum = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      sum += dot(src(uv + vec2f(f32(x), f32(y)) * o).rgb, vec3f(0.299, 0.587, 0.114));
    }
  }
  let heat = (sum / 9.0 - 0.5) * (1.0 + p.contrast / 50.0) + 0.5;
  return vec4f(mix(color.rgb, thermal_ramp(heat), p.amount / 100.0), color.a);
}
