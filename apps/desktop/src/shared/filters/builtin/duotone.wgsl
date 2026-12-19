// Duotone: the frame's brightness mapped onto a ramp between two inks, one
// for the shadows and one for the highlights.
// amount (0..100) mixes the look with the clean frame.

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let l = dot(color.rgb, vec3f(0.299, 0.587, 0.114));
  let k = 1.0 + p.contrast / 100.0;
  let t = clamp((l - 0.5) * k + 0.5, 0.0, 1.0);
  let rgb = mix(p.shadows, p.highlights, t);
  return vec4f(mix(color.rgb, rgb, p.amount / 100.0), color.a);
}
