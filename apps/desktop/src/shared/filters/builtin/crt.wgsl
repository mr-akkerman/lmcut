// A CRT screen: the picture bulges on a curved tube, scanlines run across it,
// an aperture mask splits it into red, green and blue stripes, and the
// corners darken and round off.
// amount (0..100) mixes the look with the clean frame.

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let res = max(ctx.resolution, vec2f(1.0));
  // Barrel distortion about the centre.
  let c = uv * 2.0 - vec2f(1.0);
  let k = clamp(p.curvature, 0.0, 100.0) / 100.0 * 0.22;
  let cu = c * (1.0 + k * dot(c, c));
  let suv = cu * 0.5 + vec2f(0.5);
  // Off the tube is black, with a soft rounded edge.
  let edge = min(min(suv.x, 1.0 - suv.x), min(suv.y, 1.0 - suv.y));
  let inside = smoothstep(0.0, 0.006 + k * 0.02, edge);
  let s = src(clamp(suv, vec2f(0.0), vec2f(1.0)));
  var rgb = s.rgb;
  // Scanlines every 3 pixels; bright lines bloom over the dark gaps.
  let scan = 0.5 + 0.5 * cos(suv.y * res.y * 2.0944);
  let lum = dot(rgb, vec3f(0.299, 0.587, 0.114));
  rgb = rgb * mix(1.0, mix(0.55, 1.0, max(scan, lum * 0.6)), p.scanlines / 100.0);
  // Aperture mask: each column of a triad favours one primary.
  let col = fract(suv.x * res.x / 3.0);
  let triad = vec3f(f32(col < 0.3333), f32(col >= 0.3333 && col < 0.6667), f32(col >= 0.6667));
  rgb = rgb * mix(vec3f(1.0), triad * 1.6 + vec3f(0.35), p.mask / 100.0);
  // The tube's brightness falls off toward the corners.
  rgb = rgb * (1.0 - 0.35 * dot(c, c) * k / 0.22) * 1.1;
  rgb = rgb * inside;
  // The tube carries the layer's outline: off it is black over the layer,
  // and a transparent layer bends with its picture.
  let m = p.amount / 100.0;
  return vec4f(mix(color.rgb, clamp(rgb, vec3f(0.0), vec3f(1.0)), m), mix(color.a, s.a, m));
}
