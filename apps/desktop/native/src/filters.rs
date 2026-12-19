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
/// Bytes one author type may take (nested structs and arrays included).
pub const TYPE_BYTES_MAX: u32 = 16 * 1024;
/// Bytes of local variables one author function may hold.
pub const LOCALS_BYTES_MAX: u32 = 16 * 1024;
/// Statements nested inside one another (`if`, `else if`, loops, blocks).
pub const STATEMENT_DEPTH_MAX: usize = 32;
/// Types, constants and constant expressions in the whole module.
pub const MODULE_TYPES_MAX: usize = 512;
pub const MODULE_CONSTANTS_MAX: usize = 256;
pub const MODULE_CONST_EXPRESSIONS_MAX: usize = 8192;
/// Bytes of WGSL plus GLSL one filter may translate to.
pub const OUTPUT_BYTES_MAX: usize = 1024 * 1024;
/// Bytes of the params declaration the addon reads.
pub const PARAMS_JSON_MAX: usize = 16 * 1024;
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
    /// The refusal is about this moment (the compiler is busy), not about the
    /// source: the caller may try again and must not cache it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub retry: bool,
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
  let u = uv * lm_scale;
  let t = select(lm_clamp.xy, min(u, lm_clamp.zw), u >= lm_clamp.xy);
  let c = textureSampleLevel(uTexture, uSampler, t, 0.0);
  if (!(c.a >= 0.0001)) { return vec4<f32>(0.0); }
  return vec4<f32>(clamp(c.rgb / c.a, vec3<f32>(0.0), vec3<f32>(1.0)), min(c.a, 1.0));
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
    // `frame0.w` is always 0: adding it keeps `filterParams` live in a filter
    // that reads neither `p` nor `ctx`. A driver may drop an unused uniform
    // block from the program, and Pixi's WebGL2 sync then binds a block the
    // program no longer has. A NaN or negative channel from `shade` reads 0.
    let runner = format!(
        "fn lm_run(a: vec2<f32>) -> vec4<f32> {{\n  ctx = LmCtx(filterParams.frame0.x, filterParams.frame0.y, filterParams.frame1.xy, filterParams.frame0.z);\n{load}  let s = shade(src(a), a);\n  let o = select(vec4<f32>(0.0), min(s, vec4<f32>(1.0)), s >= vec4<f32>(0.0));\n  return vec4<f32>(o.rgb * o.a, o.a + filterParams.frame0.w);\n}}\n"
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
    // Only the line breaks and blank space this scan knows: WGSL also ends a
    // line comment at `\x0b`, `\x0c`, U+0085, U+2028 and U+2029, and treats
    // U+200E and U+200F as blank, so a source using them could hide brackets
    // from the depth count below.
    let (mut line, mut col) = (1u32, 0u32);
    for ch in source.chars() {
        col += 1;
        if ch == '\n' {
            line += 1;
            col = 0;
        }
        let odd = (ch.is_control() && !matches!(ch, '\t' | '\n' | '\r'))
            || matches!(ch, '\u{2028}' | '\u{2029}' | '\u{200e}' | '\u{200f}');
        if odd {
            return Err(Diagnostic {
                message: format!(
                    "the character U+{:04X} is not allowed in a filter",
                    ch as u32
                ),
                line,
                column: col,
            });
        }
    }
    let mut stored = HashSet::new();
    for prm in params {
        let keys: Vec<String> = match prm.kind {
            ParamKind::Color3 => ["_r", "_g", "_b"]
                .iter()
                .map(|s| format!("{}{s}", prm.key))
                .collect(),
            _ => vec![prm.key.clone()],
        };
        for k in keys {
            if !stored.insert(k.clone()) {
                return Err(whole(format!(
                    "param `{}` stores as `{k}`, which another param already uses",
                    prm.key
                )));
            }
        }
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
            while i < bytes.len() && bytes[i] != b'\n' && bytes[i] != b'\r' {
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

/// `params_only`: the source is the prelude alone, so an error in it comes
/// from a param key the language reserves; otherwise a prelude error means
/// the author's text clashes with the wrapper.
fn parse_error(frame: &Frame, e: &naga::front::wgsl::ParseError, params_only: bool) -> Diagnostic {
    let span = e.labels().next().map(|(s, _)| s);
    let mut message = e.message().to_string();
    if let Some(span) = span.filter(|s| s.is_defined()) {
        if span.location(frame.source).line_number < frame.first_line {
            message = if params_only {
                let text = &frame.source[span.to_range().unwrap_or(0..0)];
                format!("param key `{text}` cannot be used: {message}")
            } else {
                format!(
                    "the filter clashes with the wrapper (a name it declares or uses?): {message}"
                )
            };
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

fn statement_depth(block: &naga::Block) -> usize {
    block
        .iter()
        .map(|s| match s {
            Statement::Loop {
                body, continuing, ..
            } => 1 + statement_depth(body).max(statement_depth(continuing)),
            Statement::Block(b) => 1 + statement_depth(b),
            Statement::If { accept, reject, .. } => {
                1 + statement_depth(accept).max(statement_depth(reject))
            }
            Statement::Switch { cases, .. } => {
                1 + cases
                    .iter()
                    .map(|c| statement_depth(&c.body))
                    .max()
                    .unwrap_or(0)
            }
            _ => 0,
        })
        .max()
        .unwrap_or(0)
}

/// Builtins the wrapper's own code names. An author declaration of one would
/// shadow it inside the wrapper (WGSL lets a module declaration hide a
/// predeclared name), so `src` could sample somewhere else.
const WRAPPER_BUILTINS: [&str; 27] = [
    "vec2",
    "vec3",
    "vec4",
    "f32",
    "i32",
    "u32",
    "bool",
    "array",
    "texture_2d",
    "sampler",
    "clamp",
    "textureSampleLevel",
    "min",
    "select",
    "bitcast",
    "floor",
    "fract",
    "mix",
    "private",
    "uniform",
    "position",
    "location",
    "builtin",
    "group",
    "binding",
    "vertex",
    "fragment",
];

/// The source with its comments blanked, line breaks kept.
fn without_comments(source: &str) -> String {
    let b = source.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let (mut i, mut block) = (0usize, 0usize);
    while i < b.len() {
        let two = (b[i], b.get(i + 1).copied());
        if block > 0 {
            match two {
                (b'*', Some(b'/')) => {
                    block -= 1;
                    out.extend_from_slice(b"  ");
                    i += 2;
                }
                (b'/', Some(b'*')) => {
                    block += 1;
                    out.extend_from_slice(b"  ");
                    i += 2;
                }
                _ => {
                    out.push(if b[i] == b'\n' { b'\n' } else { b' ' });
                    i += 1;
                }
            }
            continue;
        }
        match two {
            (b'/', Some(b'/')) => {
                while i < b.len() && b[i] != b'\n' && b[i] != b'\r' {
                    out.push(b' ');
                    i += 1;
                }
            }
            (b'/', Some(b'*')) => {
                block = 1;
                out.extend_from_slice(b"  ");
                i += 2;
            }
            _ => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8(out).unwrap_or_default()
}

/// Refuses a declaration named after a builtin the wrapper uses. Lexical, as
/// an `alias` leaves no trace in the IR.
fn shadow_check(source: &str) -> Result<(), Diagnostic> {
    let text = without_comments(source);
    let mut prev: Option<&str> = None;
    // Only module scope: a local `var min` hides nothing inside the wrapper.
    let mut depth = 0usize;
    let (mut line, mut col) = (1u32, 1u32);
    let mut i = 0usize;
    let b = text.as_bytes();
    while i < b.len() {
        let c = b[i];
        if c.is_ascii_alphabetic() || c == b'_' {
            let start = i;
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_') {
                i += 1;
            }
            let word = &text[start..i];
            if matches!(
                prev,
                Some("fn" | "struct" | "alias" | "const" | "var" | "override")
            ) && depth == 0
                && WRAPPER_BUILTINS.contains(&word)
            {
                return Err(Diagnostic {
                    message: format!(
                        "`{word}` is a builtin the wrapper uses; give the declaration another name"
                    ),
                    line,
                    column: col,
                });
            }
            col += (i - start) as u32;
            prev = Some(word);
            continue;
        }
        if c == b'\n' {
            line += 1;
            col = 1;
        } else {
            col += 1;
        }
        match c {
            b'{' => depth += 1,
            b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
        if !c.is_ascii_whitespace() && c != b'<' && c != b'>' {
            prev = None;
        }
        i += 1;
    }
    Ok(())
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
    if module.types.len() > MODULE_TYPES_MAX
        || module.constants.len() > MODULE_CONSTANTS_MAX
        || module.global_expressions.len() > MODULE_CONST_EXPRESSIONS_MAX
    {
        return Err(whole(format!(
            "the filter declares too much: at most {MODULE_TYPES_MAX} types, {MODULE_CONSTANTS_MAX} constants and {MODULE_CONST_EXPRESSIONS_MAX} constant expressions"
        )));
    }
    let gctx = module.to_ctx();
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
                if GL_SHELL_NAMES.contains(&name.as_str()) {
                    return Err(frame.diag(
                        format!("`{name}` is a name the shader shell uses"),
                        Some(span),
                    ));
                }
                if let TypeInner::Struct { members, .. } = &ty.inner {
                    for m in members.iter().filter_map(|m| m.name.as_deref()) {
                        name_ok(m).map_err(|e| frame.diag(e, Some(span)))?;
                    }
                }
            }
        }
        if prelude.types.iter().all(|(_, t)| t != ty) {
            let bytes = ty.inner.size(gctx);
            if bytes > TYPE_BYTES_MAX {
                return Err(frame.diag(
                    format!(
                        "a type of {bytes} bytes; a filter's types are limited to {TYPE_BYTES_MAX}"
                    ),
                    Some(span),
                ));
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
            // A wrapper function calls only the wrapper's: a call to anything
            // else means the author's text shadowed a builtin it uses.
            let mut calls = Vec::new();
            collect_calls(&f.body, &mut calls);
            if let Some(t) = calls.iter().find(|t| {
                !module.functions[**t]
                    .name
                    .as_deref()
                    .is_some_and(|n| prelude_fns.contains(n))
            }) {
                let tname = module.functions[*t].name.clone().unwrap_or_default();
                return Err(frame.diag(
                    format!(
                        "`{tname}` is a builtin the wrapper uses; give the function another name"
                    ),
                    Some(module.functions.get_span(*t)),
                ));
            }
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
        if statement_depth(&f.body) > STATEMENT_DEPTH_MAX {
            return Err(frame.diag(
                format!("statements nest deeper than {STATEMENT_DEPTH_MAX} levels in `{name}` (an `else if` chain counts each link)"),
                Some(span),
            ));
        }
        for a in &f.arguments {
            if let Some(n) = &a.name {
                name_ok(n).map_err(|m| frame.diag(m, Some(span)))?;
            }
            if matches!(
                module.types[a.ty].inner,
                TypeInner::Image { .. } | TypeInner::Sampler { .. }
            ) {
                return Err(frame.diag("a filter takes no texture or sampler arguments; read the frame through `src(uv)`".into(), Some(span)));
            }
        }
        let locals: u32 = f
            .local_variables
            .iter()
            .map(|(_, l)| module.types[l.ty].inner.size(gctx))
            .fold(0u32, u32::saturating_add);
        if locals > LOCALS_BYTES_MAX {
            return Err(frame.diag(
                format!("`{name}` holds {locals} bytes of local variables; a function is limited to {LOCALS_BYTES_MAX}"),
                Some(span),
            ));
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
            if matches!(
                e,
                Expression::ImageSample { .. }
                    | Expression::ImageLoad { .. }
                    | Expression::ImageQuery { .. }
            ) {
                return Err(frame.diag(
                    "a filter reads the frame through `src(uv)`, not texture builtins".into(),
                    Some(f.expressions.get_span(eh)),
                ));
            }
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

fn parse(frame: &Frame, params_only: bool) -> Result<Module, Diagnostic> {
    naga::front::wgsl::parse_str(frame.source).map_err(|e| parse_error(frame, &e, params_only))
}

fn validate(frame: &Frame, module: &Module) -> Result<naga::valid::ModuleInfo, Diagnostic> {
    Validator::new(ValidationFlags::all(), Capabilities::empty())
        .validate(module)
        .map_err(|e| validation_error(frame, &e))
}

fn parse_validate(frame: &Frame) -> Result<(Module, naga::valid::ModuleInfo), Diagnostic> {
    let module = parse(frame, false)?;
    let info = validate(frame, &module)?;
    Ok((module, info))
}

fn internal(what: &str, e: impl std::fmt::Display) -> Diagnostic {
    whole(format!("the filter could not be translated ({what}): {e}"))
}

/// Replaces whole identifiers only: `x_group_1_binding_0_fs` stays.
fn replace_word(text: &str, from: &str, to: &str) -> (String, usize) {
    let ident = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    let b = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    let mut n = 0;
    for (at, _) in text.match_indices(from) {
        let end = at + from.len();
        let before = at.checked_sub(1).map(|i| b[i]);
        if at < last || before.is_some_and(ident) || b.get(end).copied().is_some_and(ident) {
            continue;
        }
        out.push_str(&text[last..at]);
        out.push_str(to);
        last = end;
        n += 1;
    }
    out.push_str(&text[last..]);
    (out, n)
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
        let (next, n) = replace_word(&out, from, to);
        if n == 0 {
            return Err(internal("glsl", format!("missing {from}")));
        }
        out = next;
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
    shadow_check(source)?;
    let (prelude, runner) = wrapper(params);
    let author_lines = lines(source) + 1;
    // The prelude alone: what the wrapper declares.
    let base = Frame {
        source: &prelude,
        first_line: u32::MAX,
        author_lines: 0,
    };
    let prelude_module = parse(&base, true)?;
    validate(&base, &prelude_module)
        .map_err(|d| whole(format!("the params cannot be declared: {}", d.message)))?;
    // The author's text after the prelude, and nothing after it, so its last
    // declaration cannot reach into the wrapper's entry points.
    let author_src = format!("{prelude}{source}\n");
    let frame = Frame {
        source: &author_src,
        first_line: lines(&prelude) + 1,
        author_lines,
    };
    let module = parse(&frame, false)?;
    // Inspected before validation: the bounds keep the validator's and the
    // back ends' recursion shallow.
    inspect(&module, &prelude_module, &frame)?;
    validate(&frame, &module)?;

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
    if wgsl.len() + glsl.len() > OUTPUT_BYTES_MAX {
        return Err(whole(format!(
            "the filter translates to more than {} KB of shader code",
            OUTPUT_BYTES_MAX / 1024
        )));
    }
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
    let answer = |d: Diagnostic, retry: bool| CompileAnswer {
        ok: false,
        wgsl: None,
        glsl: None,
        errors: vec![d],
        retry,
    };
    // The cheap bounds first, before a slot or a thread is taken.
    if let Err(d) = pre_check(&source, &params).and_then(|()| shadow_check(&source)) {
        return answer(d, false);
    }
    if RUNNING.fetch_add(1, Ordering::SeqCst) >= CONCURRENT_MAX {
        RUNNING.fetch_sub(1, Ordering::SeqCst);
        return answer(
            whole("too many filters are compiling; try again shortly"),
            true,
        );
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
        return answer(whole(format!("the compiler could not start: {e}")), true);
    }
    match rx.recv_timeout(TIME_BUDGET) {
        Ok(Ok(Ok(c))) => CompileAnswer {
            ok: true,
            wgsl: Some(c.wgsl),
            glsl: Some(c.glsl),
            errors: vec![],
            retry: false,
        },
        Ok(Ok(Err(d))) => answer(d, false),
        Ok(Err(_)) => answer(whole("the compiler failed on this source"), false),
        // The same source would take as long again: not a retry.
        Err(_) => answer(
            whole(format!(
                "the filter took longer than {}s to compile",
                TIME_BUDGET.as_secs()
            )),
            false,
        ),
    }
}

/// `compileFilter(source, paramsJson)`: the [`CompileAnswer`] as JSON.
#[napi_derive::napi]
#[cfg_attr(test, allow(dead_code))] // napi registration is absent in a Rust unit-test executable.
pub async fn compile_filter(source: String, params_json: String) -> napi::Result<String> {
    let parsed = if params_json.len() > PARAMS_JSON_MAX {
        Err(format!(
            "the params declaration is over {PARAMS_JSON_MAX} bytes"
        ))
    } else {
        serde_json::from_str::<Vec<ParamDecl>>(&params_json).map_err(|e| e.to_string())
    };
    let params: Vec<ParamDecl> = match parsed {
        Ok(p) => p,
        Err(e) => {
            let a = CompileAnswer {
                ok: false,
                wgsl: None,
                glsl: None,
                errors: vec![whole(format!("params: {e}"))],
                retry: false,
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
