// Comic book: flat, saturated colour in a few levels, black ink on the
// edges, and a dot screen in the shadows.
// amount (0..100) mixes the look with the clean frame.

fn comic_luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.299, 0.587, 0.114));
}

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let res = max(ctx.resolution, vec2f(1.0));
  // Sobel on brightness, `line` pixels apart: the ink outlines.
  let o = max(p.line, 0.5) / res;
  let tl = comic_luma(src(uv + vec2f(-o.x, -o.y)).rgb);
  let tc = comic_luma(src(uv + vec2f(0.0, -o.y)).rgb);
  let tr = comic_luma(src(uv + vec2f(o.x, -o.y)).rgb);
  let ml = comic_luma(src(uv + vec2f(-o.x, 0.0)).rgb);
  let mr = comic_luma(src(uv + vec2f(o.x, 0.0)).rgb);
  let bl = comic_luma(src(uv + vec2f(-o.x, o.y)).rgb);
  let bc = comic_luma(src(uv + vec2f(0.0, o.y)).rgb);
  let br = comic_luma(src(uv + vec2f(o.x, o.y)).rgb);
  let gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  let gy = (bl + 2.0 * bc + br) - (tl + 2.0 * tc + tr);
  let edge = smoothstep(0.25, 0.55, length(vec2f(gx, gy)));
  // Flat colour: saturated, then cut to `levels` steps a channel.
  let l = comic_luma(color.rgb);
  var rgb = clamp(mix(vec3f(l), color.rgb, 1.5), vec3f(0.0), vec3f(1.0));
  // `levels` steps a channel, whole even while keyframed between values.
  let steps = max(floor(p.levels), 2.0) - 1.0;
  rgb = floor(rgb * steps + vec3f(0.5)) / steps;
  // A dot screen darkens the shadows.
  let g = fract(uv * res / 6.0) - vec2f(0.5);
  let dots = step(length(g), (1.0 - l) * 0.45) * (1.0 - smoothstep(0.3, 0.6, l));
  rgb = rgb * (1.0 - dots * 0.35 * p.dots / 100.0);
  rgb = mix(rgb, vec3f(0.04), edge * p.ink / 100.0);
  return vec4f(mix(color.rgb, clamp(rgb, vec3f(0.0), vec3f(1.0)), p.amount / 100.0), color.a);
}
