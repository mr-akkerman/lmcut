// Night vision: an image intensifier's green picture, amplified, noisy and
// seen through a round eyepiece.
// amount (0..100) mixes the look with the clean frame.

fn shade(color: vec4f, uv: vec2f) -> vec4f {
  let res = max(ctx.resolution, vec2f(1.0));
  let l = dot(color.rgb, vec3f(0.299, 0.587, 0.114));
  // Amplification lifts the shadows hardest.
  let gain = 1.0 + p.gain / 50.0;
  var v = pow(max(l, 0.0), 0.75) * gain;
  // Intensifier noise: coarse speckle, new every frame.
  let n = hash(vec3f(floor(uv * res / 1.5), f32(ctx.frame))) - 0.5;
  v = v + n * 0.35 * p.noise / 100.0;
  // A faint hum of rows, rolling slowly.
  v = v * (0.96 + 0.04 * sin(uv.y * res.y * 0.5 + ctx.time_s * 6.0));
  var rgb = vec3f(0.12, 1.0, 0.25) * v + vec3f(0.01, 0.06, 0.02);
  // The eyepiece: a soft circle on the frame's short side.
  let d = length((uv - vec2f(0.5)) * vec2f(res.x / res.y, 1.0));
  rgb = rgb * mix(1.0, 1.0 - smoothstep(0.38, 0.52, d), p.vignette / 100.0);
  return vec4f(mix(color.rgb, clamp(rgb, vec3f(0.0), vec3f(1.0)), p.amount / 100.0), color.a);
}
