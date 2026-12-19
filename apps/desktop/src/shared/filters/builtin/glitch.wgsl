// Digital glitch: bands of rows jump sideways, the colour channels split,
// and blocks of the picture corrupt, changing `rate` times a second.
// amount (0..100) mixes the look with the clean frame.

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let res = max(ctx.resolution, vec2f(1.0));
  let step_t = floor(ctx.time_s * max(p.rate, 0.1));
  let blocks = p.blocks / 100.0;
  // A burst on roughly half the steps; the rest stay nearly clean.
  let burst = step(0.45, hash(vec3f(step_t, 9.0, 9.0)));
  // Row bands, a new set every step.
  let band = floor(uv.y * mix(6.0, 40.0, hash(vec3f(step_t, 4.0, 0.0))));
  let jump = step(1.0 - 0.4 * blocks, hash(vec3f(band, step_t, 1.0))) * burst;
  let dx = (hash(vec3f(band, step_t, 2.0)) - 0.5) * 0.12 * jump;
  // Channel split, wider inside a burst.
  let split = p.shift / res.x * (0.4 + burst);
  let r = src(vec2f(uv.x + dx + split, uv.y)).r;
  let g = src(vec2f(uv.x + dx, uv.y)).g;
  let b = src(vec2f(uv.x + dx - split, uv.y)).b;
  var rgb = vec3f(r, g, b);
  // Corrupted blocks: channels swapped and inverted, or crushed to few levels.
  let cell = floor(uv * vec2f(16.0, 9.0));
  let h = hash(vec3f(cell, step_t + 5.0));
  let corrupt = step(1.0 - 0.12 * blocks, h) * burst;
  let crushed = floor(rgb * 3.0) / 3.0;
  rgb = mix(rgb, select(crushed, vec3f(1.0) - rgb.gbr, h > 1.0 - 0.06 * blocks), corrupt);
  return vec4f(mix(color.rgb, clamp(rgb, vec3f(0.0), vec3f(1.0)), p.amount / 100.0), color.a);
}
