//! The custom filter compiler (ADR 0174, docs/security.md § Custom filters).
//!
//! An author writes `fn shade(color: vec4f, uv: vec2f) -> vec4f` and helper
//! functions in WGSL. This module puts them inside the app's own wrapper,
//! parses and validates with `naga`, inspects the IR (only functions, no
//! resources, bounded arrays and loops, no reads but `src`, `p` and `ctx`),
//! and returns:
//! - `wgsl`: the whole filter module re-emitted from the checked IR, for
//!   Pixi's WebGPU filter path;
//! - `glsl`: a GLSL ES 3.00 fragment stage, `naga`'s translation inside the
//!   app's shell: the names Pixi's WebGL2 filter path binds (`vTextureCoord`,
//!   `finalColor`, `uTexture`, the loose global filter uniforms, and the
//!   `filterParams` uniform block) are the shell's, never the author's.
//!
//! Nothing the author typed reaches Pixi as text. A parse runs off the event
//! loop on its own thread with a large stack, under `catch_unwind` and a time
//! budget, after a size, parameter and nesting pre-check, so a pathological
//! source can neither hang nor crash main.

use std::collections::HashSet;
use std::fmt::Write as _;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use naga::valid::{Capabilities, ValidationFlags, Validator};
use naga::{Expression, Module, Statement, TypeInner};
use serde::{Deserialize, Serialize};

/// Source bytes a filter may have.
pub const SOURCE_MAX_BYTES: usize = 64 * 1024;
/// Params a filter may declare: one `vec4` slot each.
pub const PARAMS_MAX: usize = 24;
/// Bracket nesting `( [ {` the pre-check allows: the parser recurses on it.
pub const NESTING_MAX: usize = 32;
/// A run of prefix operators the pre-check allows: each is a parser frame.
pub const PREFIX_RUN_MAX: usize = 32;
/// Loops nested inside one another in one function.
pub const LOOP_DEPTH_MAX: usize = 4;
/// Elements in one array type, nested arrays multiplied.
pub const ARRAY_ELEMENTS_MAX: u64 = 1024;
/// Functions the author may declare.
pub const FUNCTIONS_MAX: usize = 64;
/// Expressions in one author function: the back ends recurse on their trees.
pub const EXPRESSIONS_MAX: usize = 8192;
/// Wall time for one compile.
const TIME_BUDGET: Duration = Duration::from_secs(3);
/// Compiles allowed at once: a timed-out one keeps its thread until it ends.
const CONCURRENT_MAX: usize = 4;
/// Stack for the compile thread: parsing and emitting recurse.
const STACK_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ParamKind {
    Number,
    Color3,
    Toggle,
}

/// One declared param, in declaration order: its slot is its index.
#[derive(Debug, Clone, Deserialize)]
pub struct ParamDecl {
    pub key: String,
    pub kind: ParamKind,
}

/// A problem with the source, at a 1-based line and column of the author's
/// text (0 when it is about the whole filter).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Diagnostic {
    pub message: String,
    pub line: u32,
    pub column: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct Compiled {
    pub wgsl: String,
    pub glsl: String,
}

/// The answer the addon returns as JSON.
#[derive(Debug, Serialize)]
pub struct CompileAnswer {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wgsl: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glsl: Option<String>,
    pub errors: Vec<Diagnostic>,
}

fn whole(message: impl Into<String>) -> Diagnostic {
    Diagnostic {
        message: message.into(),
        line: 0,
        column: 0,
    }
}

// ---------------------------------------------------------------- wrapper

const GLOBALS: &str = r#"struct GlobalFilterUniforms {
  uInputSize: vec4<f32>,
  uInputPixel: vec4<f32>,
  uInputClamp: vec4<f32>,
  uOutputFrame: vec4<f32>,
  uGlobalFrame: vec4<f32>,
  uOutputTexture: vec4<f32>,
};
@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
struct LmFilterParams { slots: array<vec4<f32>, 24>, frame0: vec4<f32>, frame1: vec4<f32> };
@group(1) @binding(0) var<uniform> filterParams: LmFilterParams;
struct LmCtx { time_s: f32, frame: f32, resolution: vec2<f32>, seed: f32 };
"#;

const HELPERS: &str = r#"var<private> ctx: LmCtx;
var<private> p: LmParams;
var<private> lm_scale: vec2<f32>;
var<private> lm_clamp: vec4<f32>;
fn src(uv: vec2<f32>) -> vec4<f32> {
  let t = clamp(uv * lm_scale, lm_clamp.xy, lm_clamp.zw);
  let c = textureSampleLevel(uTexture, uSampler, t, 0.0);
  if (c.a <= 0.0) { return vec4<f32>(0.0); }
  return vec4<f32>(c.rgb / c.a, c.a);
}
fn lm_pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn lm_cell(c: vec3<i32>) -> f32 {
  let q = bitcast<vec3<u32>>(c);
  let h = lm_pcg(q.x ^ lm_pcg(q.y ^ lm_pcg(q.z ^ lm_pcg(u32(ctx.seed)))));
  return f32(h >> 8u) / 16777216.0;
}
fn hash(x: vec3<f32>) -> f32 {
  return lm_cell(vec3<i32>(floor(x)));
}
fn noise(x: vec3<f32>) -> f32 {
  let i = vec3<i32>(floor(x));
  let f = fract(x);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(lm_cell(i), lm_cell(i + vec3<i32>(1, 0, 0)), u.x);
  let b = mix(lm_cell(i + vec3<i32>(0, 1, 0)), lm_cell(i + vec3<i32>(1, 1, 0)), u.x);
  let c = mix(lm_cell(i + vec3<i32>(0, 0, 1)), lm_cell(i + vec3<i32>(1, 0, 1)), u.x);
  let d = mix(lm_cell(i + vec3<i32>(0, 1, 1)), lm_cell(i + vec3<i32>(1, 1, 1)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}
"#;

/// Names only the wrapper may read or call from a function.
const READABLE_GLOBALS: [&str; 2] = ["p", "ctx"];
const CALLABLE_HELPERS: [&str; 3] = ["src", "hash", "noise"];
/// Global names the GLSL shell declares beside `naga`'s output.
const GL_SHELL_NAMES: [&str; 9] = [
    "vTextureCoord",
    "finalColor",
    "uInputSize",
    "uInputClamp",
    "uOutputFrame",
    "uInputPixel",
    "uGlobalFrame",
    "uOutputTexture",
    "main",
];

fn params_struct(params: &[ParamDecl]) -> (String, String) {
    let mut decl = String::from("struct LmParams {");
    let mut load = String::from("  p = LmParams(");
    if params.is_empty() {
        decl.push_str(" lm_none: f32 };\n");
        load.push_str("0.0);\n");
        return (decl, load);
    }
    for (i, prm) in params.iter().enumerate() {
        let (ty, swz) = match prm.kind {
            ParamKind::Color3 => ("vec3<f32>", "xyz"),
            ParamKind::Number | ParamKind::Toggle => ("f32", "x"),
        };
        let _ = write!(decl, " {}: {},", prm.key, ty);
        let _ = write!(
            load,
            "{}filterParams.slots[{i}].{swz}",
            if i > 0 { ", " } else { "" }
        );
    }
    decl.push_str(" };\n");
    load.push_str(");\n");
    (decl, load)
}

/// The prelude before the author's text and the runner after it.
fn wrapper(params: &[ParamDecl]) -> (String, String) {
    let (decl, load) = params_struct(params);
    let prelude = format!("{GLOBALS}{decl}{HELPERS}");
    let runner = format!(
        "fn lm_run(a: vec2<f32>) -> vec4<f32> {{\n  ctx = LmCtx(filterParams.frame0.x, filterParams.frame0.y, filterParams.frame1.xy, filterParams.frame0.z);\n{load}  let o = clamp(shade(src(a), a), vec4<f32>(0.0), vec4<f32>(1.0));\n  return vec4<f32>(o.rgb * o.a, o.a);\n}}\n"
    );
    (prelude, runner)
}

const GPU_ENTRY: &str = r#"struct LmVsOut { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex
fn mainVertex(@location(0) aPosition: vec2<f32>) -> LmVsOut {
  var position = aPosition * gfu.uOutputFrame.zw + gfu.uOutputFrame.xy;
  position.x = position.x * (2.0 / gfu.uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * gfu.uOutputTexture.z / gfu.uOutputTexture.y) - gfu.uOutputTexture.z;
  return LmVsOut(vec4<f32>(position, 0.0, 1.0), aPosition * (gfu.uOutputFrame.zw * gfu.uInputSize.zw));
}
@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  lm_scale = gfu.uOutputFrame.zw * gfu.uInputSize.zw;
  lm_clamp = gfu.uInputClamp;
  return lm_run(uv / lm_scale);
}
"#;

/// The GL module's entry: `naga`'s `main` for it is replaced by the shell's,
/// which reads Pixi's loose uniforms.
const GL_ENTRY: &str = r#"@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  return lm_run(uv);
}
"#;

const GL_MAIN: &str = r#"uniform vec4 uInputSize;
uniform vec4 uInputClamp;
uniform vec4 uOutputFrame;

void main() {
    lm_scale = uOutputFrame.zw * uInputSize.zw;
    lm_clamp = uInputClamp;
    finalColor = lm_run(vTextureCoord / lm_scale);
}
"#;

// ---------------------------------------------------------------- pre-check

fn key_ok(key: &str) -> bool {
    let b = key.as_bytes();
    !b.is_empty()
        && b.len() <= 32
        && b[0].is_ascii_lowercase()
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
}

fn pre_check(source: &str, params: &[ParamDecl]) -> Result<(), Diagnostic> {
    if source.len() > SOURCE_MAX_BYTES {
        return Err(whole(format!(
            "the source is {} bytes; a filter is limited to {SOURCE_MAX_BYTES}",
            source.len()
        )));
    }
    if params.len() > PARAMS_MAX {
        return Err(whole(format!(
            "{} params; a filter is limited to {PARAMS_MAX}",
            params.len()
        )));
    }
    let mut seen = HashSet::new();
    for prm in params {
        if !key_ok(&prm.key) {
            return Err(whole(format!(
                "param key `{}` must match ^[a-z][a-z0-9_]{{0,31}}$",
                prm.key
            )));
        }
        if !seen.insert(prm.key.as_str()) {
            return Err(whole(format!("param key `{}` is declared twice", prm.key)));
        }
    }
    if source.contains('\0') {
        return Err(whole("the source contains a NUL character"));
    }
    // Bracket depth and prefix-operator runs, outside comments: each level is
    // a parser frame, and the parser is not depth-limited.
    let (mut depth, mut run) = (0usize, 0usize);
    let (mut line, mut col) = (1u32, 0u32);
    let bytes = source.as_bytes();
    let mut i = 0;
    let mut block = 0usize;
    while i < bytes.len() {
        let c = bytes[i];
        col += 1;
        if c == b'\n' {
            line += 1;
            col = 0;
        }
        if block > 0 {
            if c == b'*' && bytes.get(i + 1) == Some(&b'/') {
                block -= 1;
                i += 2;
                col += 1;
                continue;
            }
            if c == b'/' && bytes.get(i + 1) == Some(&b'*') {
                block += 1;
                i += 2;
                col += 1;
                continue;
            }
            i += 1;
            continue;
        }
        if c == b'/' && bytes.get(i + 1) == Some(&b'/') {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if c == b'/' && bytes.get(i + 1) == Some(&b'*') {
            block = 1;
            i += 2;
            col += 1;
            continue;
        }
        match c {
            b'(' | b'[' | b'{' => {
                depth += 1;
                if depth > NESTING_MAX {
                    return Err(Diagnostic {
                        message: format!("brackets nest deeper than {NESTING_MAX} levels"),
                        line,
                        column: col,
                    });
                }
            }
            b')' | b']' | b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
        if matches!(c, b'-' | b'!' | b'~' | b'*' | b'&') {
            run += 1;
            if run > PREFIX_RUN_MAX {
                return Err(Diagnostic {
                    message: format!("more than {PREFIX_RUN_MAX} operators in a row"),
                    line,
                    column: col,
                });
            }
        } else if !c.is_ascii_whitespace() {
            run = 0;
        }
        i += 1;
    }
    if block > 0 {
        return Err(whole("a block comment is not closed"));
    }
    Ok(())
}

// ---------------------------------------------------------------- locations

/// Where the author's text sits in a module source.
struct Frame<'a> {
    source: &'a str,
    first_line: u32,
    author_lines: u32,
}

impl Frame<'_> {
    fn diag(&self, message: String, span: Option<naga::Span>) -> Diagnostic {
        let Some(span) = span.filter(|s| s.is_defined()) else {
            return whole(message);
        };
        let loc = span.location(self.source);
        let line = loc.line_number;
        if line < self.first_line {
            return whole(message);
        }
        let rel = (line - self.first_line + 1).min(self.author_lines.max(1));
        Diagnostic {
            message,
            line: rel,
            column: if line - self.first_line + 1 > self.author_lines {
                0
            } else {
                loc.line_position
            },
        }
    }
}

fn lines(s: &str) -> u32 {
    s.bytes().filter(|b| *b == b'\n').count() as u32
}

fn parse_error(frame: &Frame, e: &naga::front::wgsl::ParseError) -> Diagnostic {
    let span = e.labels().next().map(|(s, _)| s);
    let mut message = e.message().to_string();
    if let Some(span) = span.filter(|s| s.is_defined()) {
        // A prelude error comes from a param key the language reserves.
        if span.location(frame.source).line_number < frame.first_line {
            let text = &frame.source[span.to_range().unwrap_or(0..0)];
            message = format!("param key `{text}` cannot be used: {message}");
        }
    }
    frame.diag(message, span)
}

fn validation_error(frame: &Frame, e: &naga::WithSpan<naga::valid::ValidationError>) -> Diagnostic {
    let mut message = e.as_inner().to_string();
    let mut src: Option<&dyn std::error::Error> = std::error::Error::source(e.as_inner());
    while let Some(s) = src {
        let _ = write!(message, ": {s}");
        src = s.source();
    }
    frame.diag(message, e.spans().next().map(|(s, _)| *s))
}

// ---------------------------------------------------------------- IR checks

fn name_ok(name: &str) -> Result<(), String> {
    if name.starts_with('_')
        || name.starts_with("lm_")
        || name.starts_with("Lm")
        || name.starts_with("gl_")
    {
        return Err(format!(
            "`{name}`: names starting with `_`, `lm_`, `Lm` or `gl_` are the wrapper's"
        ));
    }
    Ok(())
}

fn loop_depth(block: &naga::Block) -> usize {
    block
        .iter()
        .map(|s| match s {
            Statement::Loop {
                body, continuing, ..
            } => 1 + loop_depth(body).max(loop_depth(continuing)),
            Statement::Block(b) => loop_depth(b),
            Statement::If { accept, reject, .. } => loop_depth(accept).max(loop_depth(reject)),
            Statement::Switch { cases, .. } => {
                cases.iter().map(|c| loop_depth(&c.body)).max().unwrap_or(0)
            }
            _ => 0,
        })
        .max()
        .unwrap_or(0)
}

fn array_elements(module: &Module, ty: naga::Handle<naga::Type>) -> Result<u64, String> {
    match module.types[ty].inner {
        TypeInner::Array { base, size, .. } => {
            let n = match size {
                naga::ArraySize::Constant(n) => u64::from(n.get()),
                _ => return Err("arrays must have a constant size".into()),
            };
            Ok(n.saturating_mul(array_elements(module, base)?))
        }
        TypeInner::BindingArray { .. } => Err("binding arrays are not allowed".into()),
        _ => Ok(1),
    }
}

/// Inspects the author's part of the checked-in module: `prelude_names` are
/// the functions the wrapper declares.
fn inspect(module: &Module, prelude: &Module, frame: &Frame) -> Result<(), Diagnostic> {
    if !module.entry_points.is_empty() {
        return Err(whole(
            "a filter declares no entry points; write `fn shade(color: vec4f, uv: vec2f) -> vec4f`",
        ));
    }
    if !module.overrides.is_empty() {
        return Err(whole("`override` declarations are not allowed"));
    }
    if module.global_variables.len() != prelude.global_variables.len() {
        let extra = module
            .global_variables
            .iter()
            .nth(prelude.global_variables.len())
            .map(|(h, _)| h);
        let span = extra.map(|h| module.global_variables.get_span(h));
        return Err(frame.diag(
            "a filter declares no module-scope `var`, bindings or storage; params come through `p`"
                .into(),
            span,
        ));
    }
    for (h, ty) in module.types.iter() {
        let span = module.types.get_span(h);
        if let Some(name) = &ty.name {
            if prelude
                .types
                .iter()
                .all(|(_, t)| t.name.as_deref() != Some(name))
            {
                name_ok(name).map_err(|m| frame.diag(m, Some(span)))?;
            }
        }
        let n = array_elements(module, h).map_err(|m| frame.diag(m, Some(span)))?;
        if n > ARRAY_ELEMENTS_MAX {
            return Err(frame.diag(
                format!("an array of {n} elements; a filter is limited to {ARRAY_ELEMENTS_MAX}"),
                Some(span),
            ));
        }
    }
    for (h, c) in module.constants.iter() {
        if let Some(name) = &c.name {
            name_ok(name).map_err(|m| frame.diag(m, Some(module.constants.get_span(h))))?;
            if GL_SHELL_NAMES.contains(&name.as_str()) {
                return Err(frame.diag(
                    format!("`{name}` is a name the shader shell uses"),
                    Some(module.constants.get_span(h)),
                ));
            }
        }
    }
    let prelude_fns: HashSet<&str> = prelude
        .functions
        .iter()
        .filter_map(|(_, f)| f.name.as_deref())
        .collect();
    let readable: HashSet<naga::Handle<naga::GlobalVariable>> = module
        .global_variables
        .iter()
        .filter(|(_, g)| {
            g.name
                .as_deref()
                .is_some_and(|n| READABLE_GLOBALS.contains(&n))
        })
        .map(|(h, _)| h)
        .collect();
    let mut author = 0usize;
    let mut shade = None;
    for (h, f) in module.functions.iter() {
        let name = f.name.as_deref().unwrap_or("");
        if prelude_fns.contains(name) {
            continue;
        }
        author += 1;
        let span = module.functions.get_span(h);
        if author > FUNCTIONS_MAX {
            return Err(frame.diag(format!("more than {FUNCTIONS_MAX} functions"), Some(span)));
        }
        name_ok(name).map_err(|m| frame.diag(m, Some(span)))?;
        if GL_SHELL_NAMES.contains(&name) {
            return Err(frame.diag(
                format!("`{name}` is a name the shader shell uses"),
                Some(span),
            ));
        }
        if name == "shade" {
            shade = Some(h);
        }
        for a in &f.arguments {
            if let Some(n) = &a.name {
                name_ok(n).map_err(|m| frame.diag(m, Some(span)))?;
            }
        }
        for (_, l) in f.local_variables.iter() {
            if let Some(n) = &l.name {
                name_ok(n).map_err(|m| frame.diag(m, Some(span)))?;
            }
        }
        for n in f.named_expressions.values() {
            name_ok(n).map_err(|m| frame.diag(m, Some(span)))?;
        }
        if f.expressions.len() > EXPRESSIONS_MAX {
            return Err(frame.diag(
                format!("`{name}` has more than {EXPRESSIONS_MAX} expressions"),
                Some(span),
            ));
        }
        for (eh, e) in f.expressions.iter() {
            if let Expression::GlobalVariable(g) = e {
                if !readable.contains(g) {
                    let gname = module.global_variables[*g].name.clone().unwrap_or_default();
                    return Err(frame.diag(
                        format!("`{gname}` is the wrapper's: a filter reads the frame through `src(uv)` and its params through `p`"),
                        Some(f.expressions.get_span(eh)),
                    ));
                }
            }
        }
        let mut calls = Vec::new();
        collect_calls(&f.body, &mut calls);
        for target in calls {
            let tname = module.functions[target].name.as_deref().unwrap_or("");
            if prelude_fns.contains(tname) && !CALLABLE_HELPERS.contains(&tname) {
                return Err(frame.diag(
                    format!(
                        "`{tname}` is the wrapper's; a filter may call `src`, `hash` and `noise`"
                    ),
                    Some(span),
                ));
            }
        }
        if loop_depth(&f.body) > LOOP_DEPTH_MAX {
            return Err(frame.diag(
                format!("loops nest deeper than {LOOP_DEPTH_MAX} levels in `{name}`"),
                Some(span),
            ));
        }
    }
    let Some(shade) = shade else {
        return Err(whole(
            "a filter defines `fn shade(color: vec4f, uv: vec2f) -> vec4f`",
        ));
    };
    let f = &module.functions[shade];
    let is = |ty: naga::Handle<naga::Type>, size: naga::VectorSize| matches!(module.types[ty].inner, TypeInner::Vector { size: s, scalar } if s == size && scalar == naga::Scalar::F32);
    let sig = f.arguments.len() == 2
        && is(f.arguments[0].ty, naga::VectorSize::Quad)
        && is(f.arguments[1].ty, naga::VectorSize::Bi)
        && f.result
            .as_ref()
            .is_some_and(|r| is(r.ty, naga::VectorSize::Quad));
    if !sig {
        return Err(frame.diag(
            "`shade` must be `fn shade(color: vec4f, uv: vec2f) -> vec4f`".into(),
            Some(module.functions.get_span(shade)),
        ));
    }
    Ok(())
}

fn collect_calls(block: &naga::Block, out: &mut Vec<naga::Handle<naga::Function>>) {
    for s in block.iter() {
        match s {
            Statement::Call { function, .. } => out.push(*function),
            Statement::Block(b) => collect_calls(b, out),
            Statement::If { accept, reject, .. } => {
                collect_calls(accept, out);
                collect_calls(reject, out);
            }
            Statement::Switch { cases, .. } => {
                cases.iter().for_each(|c| collect_calls(&c.body, out))
            }
            Statement::Loop {
                body, continuing, ..
            } => {
                collect_calls(body, out);
                collect_calls(continuing, out);
            }
            _ => {}
        }
    }
}

// ---------------------------------------------------------------- compile

fn parse_validate(frame: &Frame) -> Result<(Module, naga::valid::ModuleInfo), Diagnostic> {
    let module = naga::front::wgsl::parse_str(frame.source).map_err(|e| parse_error(frame, &e))?;
    let info = Validator::new(ValidationFlags::all(), Capabilities::empty())
        .validate(&module)
        .map_err(|e| validation_error(frame, &e))?;
    Ok((module, info))
}

fn internal(what: &str, e: impl std::fmt::Display) -> Diagnostic {
    whole(format!("the filter could not be translated ({what}): {e}"))
}

fn emit_glsl(module: &Module, info: &naga::valid::ModuleInfo) -> Result<String, Diagnostic> {
    use naga::back::glsl;
    let options = glsl::Options {
        version: glsl::Version::Embedded {
            version: 300,
            is_webgl: true,
        },
        ..Default::default()
    };
    let pipeline = glsl::PipelineOptions {
        shader_stage: naga::ShaderStage::Fragment,
        entry_point: "mainFragment".into(),
        multiview: None,
    };
    let mut out = String::new();
    let mut writer = glsl::Writer::new(
        &mut out,
        module,
        info,
        &options,
        &pipeline,
        naga::proc::BoundsCheckPolicies::default(),
    )
    .map_err(|e| internal("glsl", e))?;
    let refl = writer.write().map_err(|e| internal("glsl", e))?;
    drop(writer);
    // `naga` writes the entry point last: the shell's `main` replaces it.
    let cut = out
        .rfind("\nvoid main() {")
        .ok_or_else(|| internal("glsl", "no main"))?;
    out.truncate(cut + 1);
    let mut renames: Vec<(String, &str)> = vec![
        ("_vs2fs_location0".into(), "vTextureCoord"),
        ("_fs2p_location0".into(), "finalColor"),
    ];
    let texture = refl
        .texture_mapping
        .keys()
        .next()
        .ok_or_else(|| internal("glsl", "no texture"))?;
    if refl.texture_mapping.len() != 1 || refl.uniforms.len() != 1 {
        return Err(internal("glsl", "unexpected resources"));
    }
    renames.push((texture.clone(), "uTexture"));
    let block = refl.uniforms.values().next().cloned().unwrap_or_default();
    renames.push((block, "filterParams"));
    // The block's instance name: the wrapper's, out of the author's names.
    renames.push(("_group_1_binding_0_fs".into(), "lm_filter_params"));
    for (from, to) in &renames {
        if !out.contains(from.as_str()) {
            return Err(internal("glsl", format!("missing {from}")));
        }
        out = out.replace(from.as_str(), to);
    }
    for name in ["lm_scale", "lm_clamp", "lm_run("] {
        if !out.contains(name) {
            return Err(internal("glsl", format!("missing {name}")));
        }
    }
    out.push_str(GL_MAIN);
    Ok(out)
}

/// Compiles on the calling thread. Use [`compile_guarded`] from the addon.
pub fn compile(source: &str, params: &[ParamDecl]) -> Result<Compiled, Diagnostic> {
    pre_check(source, params)?;
    let (prelude, runner) = wrapper(params);
    let author_lines = lines(source) + 1;
    // The prelude alone: what the wrapper declares.
    let base = Frame {
        source: &prelude,
        first_line: u32::MAX,
        author_lines: 0,
    };
    let (prelude_module, _) = parse_validate(&base)
        .map_err(|d| whole(format!("the params cannot be declared: {}", d.message)))?;
    // The author's text after the prelude, and nothing after it, so its last
    // declaration cannot reach into the wrapper's entry points.
    let author_src = format!("{prelude}{source}\n");
    let frame = Frame {
        source: &author_src,
        first_line: lines(&prelude) + 1,
        author_lines,
    };
    let (module, _) = parse_validate(&frame)?;
    inspect(&module, &prelude_module, &frame)?;

    let gpu_src = format!("{author_src}{runner}{GPU_ENTRY}");
    let gpu = Frame {
        source: &gpu_src,
        first_line: frame.first_line,
        author_lines,
    };
    let (gpu_module, gpu_info) = parse_validate(&gpu)?;
    let wgsl = naga::back::wgsl::write_string(
        &gpu_module,
        &gpu_info,
        naga::back::wgsl::WriterFlags::empty(),
    )
    .map_err(|e| internal("wgsl", e))?;

    let gl_src = format!("{author_src}{runner}{GL_ENTRY}");
    let gl = Frame {
        source: &gl_src,
        first_line: frame.first_line,
        author_lines,
    };
    let (gl_module, gl_info) = parse_validate(&gl)?;
    let glsl = emit_glsl(&gl_module, &gl_info)?;
    Ok(Compiled { wgsl, glsl })
}

static RUNNING: AtomicUsize = AtomicUsize::new(0);

struct Slot;
impl Drop for Slot {
    fn drop(&mut self) {
        RUNNING.fetch_sub(1, Ordering::SeqCst);
    }
}

/// [`compile`] on its own thread with a large stack, under `catch_unwind` and
/// the time budget. Blocks the caller: run it from a blocking task.
pub fn compile_guarded(source: String, params: Vec<ParamDecl>) -> CompileAnswer {
    let fail = |d: Diagnostic| CompileAnswer {
        ok: false,
        wgsl: None,
        glsl: None,
        errors: vec![d],
    };
    if RUNNING.fetch_add(1, Ordering::SeqCst) >= CONCURRENT_MAX {
        RUNNING.fetch_sub(1, Ordering::SeqCst);
        return fail(whole("too many filters are compiling; try again shortly"));
    }
    let slot = Slot;
    let (tx, rx) = std::sync::mpsc::channel();
    let spawned = std::thread::Builder::new()
        .name("filter-compile".into())
        .stack_size(STACK_BYTES)
        .spawn(move || {
            let _slot = slot;
            let r = std::panic::catch_unwind(|| compile(&source, &params));
            let _ = tx.send(r);
        });
    if let Err(e) = spawned {
        return fail(whole(format!("the compiler could not start: {e}")));
    }
    match rx.recv_timeout(TIME_BUDGET) {
        Ok(Ok(Ok(c))) => CompileAnswer {
            ok: true,
            wgsl: Some(c.wgsl),
            glsl: Some(c.glsl),
            errors: vec![],
        },
        Ok(Ok(Err(d))) => fail(d),
        Ok(Err(_)) => fail(whole("the compiler failed on this source")),
        Err(_) => fail(whole(format!(
            "the filter took longer than {}s to compile",
            TIME_BUDGET.as_secs()
        ))),
    }
}

/// `compileFilter(source, paramsJson)`: the [`CompileAnswer`] as JSON.
#[napi_derive::napi]
#[cfg_attr(test, allow(dead_code))] // napi registration is absent in a Rust unit-test executable.
pub async fn compile_filter(source: String, params_json: String) -> napi::Result<String> {
    let params: Vec<ParamDecl> = match serde_json::from_str(&params_json) {
        Ok(p) => p,
        Err(e) => {
            let a = CompileAnswer {
                ok: false,
                wgsl: None,
                glsl: None,
                errors: vec![whole(format!("params: {e}"))],
            };
            return serde_json::to_string(&a).map_err(|e| napi::Error::from_reason(e.to_string()));
        }
    };
    let answer = tokio::task::spawn_blocking(move || compile_guarded(source, params))
        .await
        .map_err(|e| napi::Error::from_reason(e.to_string()))?;
    serde_json::to_string(&answer).map_err(|e| napi::Error::from_reason(e.to_string()))
}

#[cfg(test)]
mod tests;
