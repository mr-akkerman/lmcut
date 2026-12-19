// The compiler on a corpus: filters that must compile (and what their
// outputs must carry for Pixi), and sources that must be refused, with where.
use super::*;

fn number(key: &str) -> ParamDecl {
    ParamDecl {
        key: key.into(),
        kind: ParamKind::Number,
    }
}
fn color(key: &str) -> ParamDecl {
    ParamDecl {
        key: key.into(),
        kind: ParamKind::Color3,
    }
}

const TINT: &str = "fn shade(color: vec4f, uv: vec2f) -> vec4f {\n  return vec4f(mix(color.rgb, p.tint, p.amount), color.a);\n}\n";

fn refused(source: &str, params: &[ParamDecl]) -> Diagnostic {
    match compile(source, params) {
        Ok(_) => panic!("compiled, but should be refused:\n{source}"),
        Err(d) => d,
    }
}

#[test]
fn a_tint_compiles_for_both_back_ends_with_the_names_pixi_binds() {
    let c = compile(TINT, &[number("amount"), color("tint")]).expect("compiles");
    for needle in [
        "@group(0) @binding(1)",
        "var uTexture: texture_2d<f32>",
        "var<uniform> filterParams",
        "fn mainVertex",
        "fn mainFragment",
        "var<uniform> gfu",
    ] {
        assert!(c.wgsl.contains(needle), "wgsl lacks {needle}:\n{}", c.wgsl);
    }
    assert!(c.glsl.starts_with("#version 300 es"), "{}", c.glsl);
    for needle in [
        "uniform highp sampler2D uTexture;",
        "uniform filterParams",
        "in vec2 vTextureCoord;",
        "out vec4 finalColor;",
        "uniform vec4 uInputClamp;",
        "void main() {",
    ] {
        assert!(c.glsl.contains(needle), "glsl lacks {needle}:\n{}", c.glsl);
    }
    // The params come from their slots, in declaration order.
    assert!(
        c.glsl.contains("lm_filter_params.slots[0]")
            && c.glsl.contains("lm_filter_params.slots[1]"),
        "{}",
        c.glsl
    );
    for gone in ["_group_", "_vs2fs_", "_fs2p_"] {
        assert!(!c.glsl.contains(gone), "glsl keeps {gone}:\n{}", c.glsl);
    }
}

#[test]
fn helpers_hash_noise_src_and_ctx_are_available() {
    let src = "fn grain(uv: vec2f) -> f32 { return noise(vec3f(uv * ctx.resolution, ctx.frame)) - 0.5; }\n\
fn shade(color: vec4f, uv: vec2f) -> vec4f {\n  let shifted = src(uv + vec2f(0.002, 0.0));\n  var c = vec3f(shifted.r, color.g, color.b);\n  for (var i = 0; i < 3; i++) { c += vec3f(hash(vec3f(uv, f32(i))) * 0.01); }\n  return vec4f(c + grain(uv) * p.amount * ctx.time_s, color.a);\n}\n";
    compile(src, &[number("amount")]).expect("compiles");
}

#[test]
fn comments_and_text_naga_ignores_do_not_reach_the_output() {
    let src = format!("// @group(3) @binding(9) var<storage> evil: array<f32>;\n/* struct X {{ a: f32 }} */\n{TINT}");
    let c = compile(&src, &[number("amount"), color("tint")]).expect("compiles");
    assert!(!c.wgsl.contains("evil") && !c.glsl.contains("evil"));
}

#[test]
fn errors_point_at_the_authors_line_and_column() {
    let d = refused(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f {\n  return colr;\n}\n",
        &[],
    );
    assert_eq!((d.line, d.column), (2, 10), "{d:?}");
    let d = refused("fn shade(color: vec4f, uv: vec2f) -> vec4f {\n  let x: f32 = vec2f(1.0);\n  return color;\n}\n", &[]);
    assert_eq!(d.line, 2, "{d:?}");
}

#[test]
fn a_missing_or_wrong_shade_is_named() {
    assert!(refused("fn other() {}\n", &[])
        .message
        .contains("fn shade("));
    let d = refused("fn shade(color: vec4f) -> vec4f { return color; }\n", &[]);
    assert!(d.message.contains("must be"), "{d:?}");
    assert_eq!(d.line, 1);
}

#[test]
fn the_sandbox_refuses_bindings_globals_entry_points_and_overrides() {
    let cases = [
        "@group(1) @binding(1) var<storage, read> data: array<f32>;\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        "@group(2) @binding(0) var other: texture_2d<f32>;\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        "var<private> keep: f32;\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        "override k: f32 = 1.0;\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n@fragment fn mainFragment2() -> @location(0) vec4f { return vec4f(1.0); }\n",
    ];
    for c in cases {
        refused(c, &[]);
    }
}

#[test]
fn a_filter_reads_the_frame_only_through_src() {
    // A NaN coordinate cannot slip past the clamp: the clamp is NaN-safe.
    let c = compile(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return src(vec2f(sqrt(uv.x - 2.0))); }\n",
        &[],
    )
    .expect("compiles");
    // Not `clamp(uv * scale, ...)`, which passes a NaN through.
    assert!(
        !c.glsl.contains("clamp(u,") && !c.glsl.contains("clamp((uv_1"),
        "{}",
        c.glsl
    );
    for src in [
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return textureSampleLevel(uTexture, uSampler, uv * 4.0, 0.0); }\n",
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return color * gfu.uInputSize.x; }\n",
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return color * filterParams.frame0.x; }\n",
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { lm_scale = vec2f(9.0); return color; }\n",
    ] {
        let d = refused(src, &[]);
        assert!(d.message.contains("wrapper's"), "{d:?}");
        assert_eq!(d.line, 1, "{d:?}");
    }
    let d = refused(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return vec4f(lm_cell(vec3<i32>(1)) ); }\n",
        &[],
    );
    assert!(d.message.contains("wrapper's"), "{d:?}");
}

#[test]
fn wrapper_and_shell_names_are_reserved() {
    for src in [
        "fn _x() -> f32 { return 1.0; }\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        "fn lm_x() -> f32 { return 1.0; }\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        "fn finalColor() -> f32 { return 1.0; }\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        "const vTextureCoord: f32 = 1.0;\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color * vTextureCoord; }\n",
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { let _group_0_binding_1_fs = 1.0; return color; }\n",
    ] {
        refused(src, &[]);
    }
}

#[test]
fn an_unclosed_declaration_cannot_swallow_the_wrapper() {
    // Without the closing brace the runner would land inside `shade`.
    refused(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return color;\n",
        &[],
    );
    refused(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n/* open",
        &[],
    );
}

#[test]
fn arrays_loops_and_size_are_bounded() {
    let big =
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { var a: array<vec4f, 4096>; return a[0]; }\n";
    assert!(refused(big, &[]).message.contains("bytes"));
    let nested = "fn shade(color: vec4f, uv: vec2f) -> vec4f { var a: array<array<f32, 64>, 64>; return color * a[0][0]; }\n";
    assert!(refused(nested, &[]).message.contains("array"));
    let loops = "fn shade(color: vec4f, uv: vec2f) -> vec4f { var c = color; loop { loop { loop { loop { loop { c.r += 0.1; break; } break; } break; } break; } break; } return c; }\n";
    assert!(refused(loops, &[]).message.contains("loops"));
    let huge = format!("// {}\n{TINT}", "x".repeat(SOURCE_MAX_BYTES));
    assert!(refused(&huge, &[number("amount"), color("tint")])
        .message
        .contains("bytes"));
}

#[test]
fn an_endless_loop_compiles_and_is_left_to_the_gpu_watchdog() {
    // Statically undecidable; the GPU process's own limits end it.
    compile("fn shade(color: vec4f, uv: vec2f) -> vec4f { var c = color; loop { c.r += 0.001; } return c; }\n", &[]).expect("compiles");
}

#[test]
fn pathological_nesting_is_refused_before_parsing() {
    let deep = format!(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f {{ return color * {}1.0{}; }}\n",
        "(".repeat(5000),
        ")".repeat(5000)
    );
    assert!(refused(&deep, &[]).message.contains("nest"));
    let neg = format!(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f {{ return color * {}1.0; }}\n",
        "- ".repeat(20000)
    );
    assert!(refused(&neg, &[]).message.contains("in a row"));
}

#[test]
fn a_long_flat_expression_compiles_within_the_budget() {
    let chain = vec!["color.r"; 4000].join(" + ");
    let src = format!(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f {{ return vec4f({chain}) / 4000.0; }}\n"
    );
    let answer = compile_guarded(src, vec![]);
    assert!(
        answer.ok || !answer.errors[0].message.contains("failed"),
        "{:?}",
        answer.errors
    );
}

#[test]
fn params_are_checked() {
    let many: Vec<ParamDecl> = (0..25).map(|i| number(&format!("k{i}"))).collect();
    assert!(refused(TINT, &many).message.contains("24"));
    assert!(refused(TINT, &[number("Bad")])
        .message
        .contains("must match"));
    assert!(refused(TINT, &[number("a"), number("a")])
        .message
        .contains("twice"));
    // A key WGSL reserves is named, not reported as a wrapper error.
    let d = refused(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        &[number("loop")],
    );
    assert!(d.message.contains("loop"), "{d:?}");
    // Twenty-four params fill the slots.
    let full: Vec<ParamDecl> = (0..24).map(|i| number(&format!("k{i}"))).collect();
    compile(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return color * p.k23; }\n",
        &full,
    )
    .expect("compiles");
}

#[test]
fn the_guarded_compile_answers_json_shaped_results() {
    let ok = compile_guarded(TINT.into(), vec![number("amount"), color("tint")]);
    assert!(ok.ok && ok.wgsl.is_some() && ok.glsl.is_some() && ok.errors.is_empty());
    let bad = compile_guarded("fn shade(".into(), vec![]);
    assert!(!bad.ok && bad.wgsl.is_none() && bad.errors.len() == 1);
}

#[test]
fn a_declaration_cannot_shadow_a_builtin_the_wrapper_uses() {
    // Shadowing `textureSampleLevel` would let `src` sample anywhere.
    let d = refused("fn textureSampleLevel(t: texture_2d<f32>, s: sampler, uv: vec2f, l: f32) -> vec4f { return vec4f(uv, 0.0, 1.0); }\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return src(uv); }\n", &[]);
    assert!(d.message.contains("textureSampleLevel"), "{d:?}");
    for src in [
        "alias f32 = i32;\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        "fn clamp(a: vec2f, b: vec2f, c: vec2f) -> vec2f { return a; }\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\nfn mix(a: f32, b: f32, t: f32) -> f32 { return a; }\n",
    ] {
        refused(src, &[]);
    }
    // A local of a builtin's name hides nothing inside the wrapper.
    compile("fn shade(color: vec4f, uv: vec2f) -> vec4f { var min = color.r; const mix = 0.5; let position = uv; return color * min * mix + vec4f(position, 0.0, 0.0); }\n", &[]).expect("compiles");
    // A builtin named in a comment is not a declaration.
    compile("// fn clamp is fine to mention\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n", &[]).expect("compiles");
}

#[test]
fn odd_line_breaks_and_blank_characters_are_refused() {
    let hidden = format!(
        "//\rfn shade(color: vec4f, uv: vec2f) -> vec4f {{ return color * {}1.0{}; }}\n",
        "(".repeat(5000),
        ")".repeat(5000)
    );
    assert!(refused(&hidden, &[]).message.contains("nest"));
    for ch in ['\u{0b}', '\u{0c}', '\u{85}', '\u{2028}', '\u{200e}'] {
        let src = format!("fn shade(color: vec4f, uv: vec2f) -> vec4f {{ return -{ch}color; }}\n");
        let d = refused(&src, &[]);
        assert!(d.message.contains("not allowed"), "{ch:?}: {d:?}");
        assert_eq!(d.line, 1);
    }
    // Ordinary non-ASCII text in a comment stays allowed.
    compile(
        "// тонировка по тёплому\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n",
        &[],
    )
    .expect("compiles");
}

#[test]
fn types_are_bounded_by_bytes_through_structs() {
    let wrapped = "struct A { x: array<vec4f, 1024> };\nstruct B { x: array<A, 1024> };\nfn shade(color: vec4f, uv: vec2f) -> vec4f { var b: B; return color; }\n";
    assert!(refused(wrapped, &[]).message.contains("bytes"));
    let locals = "fn shade(color: vec4f, uv: vec2f) -> vec4f { var a: array<vec4f, 512>; var b: array<vec4f, 512>; var c: array<vec4f, 512>; return color + a[0] + b[0] + c[0]; }\n";
    assert!(refused(locals, &[]).message.contains("local variables"));
}

#[test]
fn a_long_else_if_chain_is_refused_without_crashing() {
    let chain = "else if (b) { c.r += 0.001; } ".repeat(2000);
    let src = format!("fn shade(color: vec4f, uv: vec2f) -> vec4f {{ var c = color; let b = c.r > 0.5; if (b) {{ c.g = 0.0; }} {chain} return c; }}\n");
    let a = compile_guarded(src, vec![]);
    assert!(
        !a.ok && a.errors[0].message.contains("nest"),
        "{:?}",
        a.errors
    );
    let deep = format!(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f {{ var a: {}f32{}; return color; }}\n",
        "array<".repeat(3000),
        ", 1>".repeat(3000)
    );
    let a = compile_guarded(deep, vec![]);
    assert!(!a.ok, "a 3000-deep array type compiled");
}

#[test]
fn shell_names_and_member_names_are_checked_on_structs() {
    refused("struct uInputSize { x: f32 };\nfn shade(color: vec4f, uv: vec2f) -> vec4f { let s = uInputSize(1.0); return color * s.x; }\n", &[]);
    refused("struct S { _x: f32 };\nfn shade(color: vec4f, uv: vec2f) -> vec4f { let s = S(1.0); return color * s._x; }\n", &[]);
}

#[test]
fn stored_keys_may_not_collide() {
    let d = refused(TINT, &[color("tint"), number("tint_r")]);
    assert!(d.message.contains("tint_r"), "{d:?}");
}

#[test]
fn renames_touch_whole_identifiers_only() {
    let c = compile(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return color * p.x_group_1_binding_0_fs; }\n",
        &[number("x_group_1_binding_0_fs")],
    )
    .expect("compiles");
    assert!(c.glsl.contains("x_group_1_binding_0_fs"), "{}", c.glsl);
}

#[test]
fn a_filter_reading_no_params_keeps_the_params_block_live() {
    let c = compile(
        "fn shade(color: vec4f, uv: vec2f) -> vec4f { return vec4f(uv, 0.0, 1.0); }\n",
        &[],
    )
    .expect("compiles");
    let main = &c.glsl[c.glsl.find("vec4 lm_run(").expect("runner")..];
    assert!(main.contains("lm_filter_params.frame0_"), "{}", c.glsl);
}

#[test]
fn a_source_refused_by_its_bounds_is_not_a_retry() {
    let a = compile_guarded("x".repeat(SOURCE_MAX_BYTES + 1), vec![]);
    assert!(!a.ok && !a.retry);
}
