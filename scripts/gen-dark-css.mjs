// Builds src/styles/dark.generated.css: a dark version of every hard-coded colour in the app's stylesheets.
// Light surfaces become dark surfaces, dark text becomes light text, brand blues stay. Each rule is
// re-emitted under html[data-theme="dark"], so the light theme is untouched. Hand-tuned fixes live in
// src/styles/dark.css, which loads after this file. Run: node scripts/gen-dark-css.mjs
import fs from 'node:fs'
import postcss from 'postcss'

const SOURCES = ['src/index.css', 'src/theme.css', 'src/styles/tokens.css']
const OUT = 'src/styles/dark.generated.css'
const SCOPE = 'html[data-theme="dark"]'

// ---- colour maths (sRGB <-> OKLab/OKLCH) ----
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toGam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
function rgbToOklch([r, g, b]) {
  ;[r, g, b] = [r, g, b].map((v) => toLin(v / 255))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(A, B), Math.atan2(B, A)]
}
function oklchToRgb([L, C, h]) {
  // pull chroma in until the colour fits sRGB, so hues don't shift when clipped
  for (let i = 0; i < 40; i++) {
    const raw = oklchRaw(L, C, h)
    if (raw.every((v) => v >= -0.001 && v <= 1.001)) break
    C *= 0.92
  }
  return oklchRaw(L, C, h).map((v) => Math.round(Math.min(1, Math.max(0, toGam(Math.max(0, v)))) * 255))
}
function oklchRaw(L, C, h) {
  const A = C * Math.cos(h), B = C * Math.sin(h)
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

// ---- how each kind of colour changes ----
// Neutral greys pick up the SMILECare blue so the dark theme reads as deep navy, not grey.
const BRAND_H = 4.1 // OKLCH hue of the logo blue, in radians
const tint = (C, h, min) => (C < 0.02 ? [min, BRAND_H] : [C, h])
// White cards -> 0.25; light tints (chips, soft badges, hover rows) sit a little above the card.
const surface = ([L, C, h]) => (L >= 0.78 ? [L >= 0.995 ? 0.25 : 0.27 + (1 - L) * 0.3, ...tint(Math.min(C * 0.7, 0.05), h, 0.03)] : null)
const ink = ([L, C, h]) => (L < 0.62 ? [0.95 - L * 0.3, ...tint(Math.min(C, 0.1), h, 0.025)] : null)
const line = ([L, C, h]) => (L >= 0.72 ? [0.34 + (1 - L) * 0.3, ...tint(Math.min(C * 0.6, 0.05), h, 0.03)] : null)
const KIND = {
  background: surface, 'background-color': surface, 'background-image': surface,
  color: ink, fill: surface, 'caret-color': ink, '-webkit-text-fill-color': ink,
  border: line, 'border-color': line, 'border-top': line, 'border-bottom': line, 'border-left': line,
  'border-right': line, 'border-top-color': line, 'border-bottom-color': line, 'border-left-color': line,
  'border-right-color': line, outline: line, 'outline-color': line, 'column-rule': line, stroke: line,
}
// Custom properties carry no property name, so guess their job from their name.
function varKind(name) {
  if (/shadow/.test(name)) return 'shadow'
  if (/(ink|muted|text|-fg$|heading|title)/.test(name)) return ink
  if (/(line|border|ring|stroke)/.test(name)) return line
  if (/(bg|card|surface|soft|tile|panel|-50$|-100$|-200$|white|grad|glass|tint|wash)/.test(name)) return surface
  return null
}

const COLOR_RE = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3,4}\b|rgba?\([^)]*\)|\bwhite\b|\bblack\b/g
function parse(tok) {
  if (tok === 'white') return [255, 255, 255, 1]
  if (tok === 'black') return [0, 0, 0, 1]
  if (tok[0] === '#') {
    let h = tok.slice(1)
    if (h.length <= 4) h = [...h].map((c) => c + c).join('')
    const n = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
    return [...n, h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1]
  }
  const p = tok.match(/[\d.]+%?/g)
  if (!p || p.length < 3) return null
  const n = p.slice(0, 3).map((v) => (v.endsWith('%') ? (parseFloat(v) * 255) / 100 : parseFloat(v)))
  return [...n, p[3] !== undefined ? parseFloat(p[3]) : 1]
}
const fmt = ([r, g, b], a) => (a >= 1 ? '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('') : `rgba(${r}, ${g}, ${b}, ${+a.toFixed(3)})`)

function convert(value, fn) {
  let changed = false
  const out = value.replace(COLOR_RE, (tok) => {
    const c = parse(tok)
    if (!c) return tok
    const [r, g, b, a] = c
    if (fn === 'shadow') {
      changed = true
      return `rgba(0, 0, 0, ${+Math.min(0.6, a * 2.2 + 0.05).toFixed(3)})`
    }
    const next = fn(rgbToOklch([r, g, b]))
    if (!next) return tok
    changed = true
    return fmt(oklchToRgb(next), a)
  })
  return changed ? out : null
}

function scopeSelector(sel) {
  return sel
    .split(',')
    .map((s) => {
      s = s.trim()
      if (/^(:root|html)\b/.test(s)) return s.replace(/^(:root|html)/, SCOPE)
      return `${SCOPE} ${s}`
    })
    .join(',\n')
}

const out = postcss.root()
for (const file of SOURCES) {
  const root = postcss.parse(fs.readFileSync(file, 'utf8'), { from: file })
  root.walkRules((rule) => {
    if (rule.parent?.type === 'atrule' && /keyframes/.test(rule.parent.name)) return
    const decls = []
    rule.walkDecls((d) => {
      if (d.parent !== rule) return
      const fn = d.prop.startsWith('--') ? varKind(d.prop) : /shadow/.test(d.prop) ? 'shadow' : KIND[d.prop]
      if (!fn) return
      const v = convert(d.value, fn)
      if (v) decls.push(postcss.decl({ prop: d.prop, value: v, important: d.important }))
    })
    if (!decls.length) return
    const copy = postcss.rule({ selector: scopeSelector(rule.selector) })
    decls.forEach((d) => copy.append(d))
    // keep the rule inside the same @media / @supports wrappers
    let node = copy
    for (let p = rule.parent; p && p.type === 'atrule'; p = p.parent) {
      const wrap = postcss.atRule({ name: p.name, params: p.params })
      wrap.append(node)
      node = wrap
    }
    out.append(node)
  })
}
fs.writeFileSync(OUT, `/* GENERATED by scripts/gen-dark-css.mjs: do not edit, fix things in dark.css */\n${out.toString()}\n`)
console.log(`wrote ${OUT}: ${out.nodes.length} rules`)
