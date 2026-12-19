// Halftone print: a rotated grid of round dots, each as large as its cell is
// dark, in ink on paper, or in the cell's own colour.
// amount (0..100) mixes the look with the clean frame.

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let res = max(ctx.resolution, vec2f(1.0));
  let cell = max(p.cell, 2.0);
  let a = radians(p.angle);
  let rot = mat2x2f(cos(a), -sin(a), sin(a), cos(a));
  let inv = mat2x2f(cos(a), sin(a), -sin(a), cos(a));
  let g = rot * (uv * res) / cell;
  // The cell's centre, back in frame uv, is the colour the dot prints.
  let centre = (inv * ((floor(g) + vec2f(0.5)) * cell)) / res;
  let s = src(clamp(centre, vec2f(0.0), vec2f(1.0)));
  let l = dot(s.rgb, vec3f(0.299, 0.587, 0.114));
  // A dot's area follows the darkness; at full darkness dots touch.
  let radius = sqrt(max(1.0 - l, 0.0)) * 0.72;
  let d = length(fract(g) - vec2f(0.5));
  let aa = 1.0 / cell;
  // A dot thinner than the antialiasing fades out, so white stays paper.
  let dot_cover = (1.0 - smoothstep(radius - aa, radius + aa, d)) * smoothstep(0.0, aa, radius);
  let ink = select(p.ink, s.rgb * 0.85, p.color > 0.5);
  let rgb = mix(p.paper, ink, dot_cover);
  return vec4f(mix(color.rgb, rgb, p.amount / 100.0), color.a);
}
