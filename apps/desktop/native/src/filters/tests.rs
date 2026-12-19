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
    assert!(refused(big, &[]).message.contains("array"));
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
