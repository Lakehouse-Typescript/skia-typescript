import { DOMParser, type Element } from "@xmldom/xmldom"
import { length } from "./svg-geometry.js"
import { svgStyles, type SVGStyle as Style } from "./svg-style.js"

export function children(el: Element): Element[] {
  return Array.from(el.children)
}

export function parseSVGDocument(source: string) {
  if (source.length > 8 * 1024 * 1024) throw new RangeError("SVG markup exceeds 8 Mi characters")
  if (/<!DOCTYPE/i.test(source)) throw new SyntaxError("Expected standalone SVG markup")
  const doc = new DOMParser({
    onError: (_level, message) => {
      throw new SyntaxError(message)
    },
  }).parseFromString(source, "image/svg+xml")
  const root = doc.documentElement
  if (!root || root.localName !== "svg") throw new SyntaxError("Expected an svg root element")
  const byId = new Map<string, Element>()
  const stylesheets: string[] = []
  let hasText = false,
    nodes = 0
  function index(el: Element, depth: number) {
    if (depth > 128 || ++nodes > 25000) throw new RangeError("Excessive SVG nesting or element count")
    const id = el.getAttribute("id")
    if (id && !byId.has(id)) byId.set(id, el)
    switch (el.localName) {
      case "script":
      case "foreignObject":
      case "image":
        throw new SyntaxError("Unsupported SVG element <" + el.tagName + ">")
      case "text":
        hasText = true
        break
      case "style":
        stylesheets.push(el.textContent ?? "")
        break
    }
    for (const child of children(el)) index(child, depth + 1)
  }
  index(root, 0)
  const cascade = svgStyles(stylesheets)
  function style(el: Element, parent: Style) {
    const computed = cascade(el, parent)
    const size = computed["font-size"]
    if (size && size !== parent["font-size"]) {
      const base = Number(parent["font-size"] ?? 16)
      computed["font-size"] = String(length(size, 16, base, base))
    }
    if (computed.color?.toLowerCase() === "currentcolor") computed.color = parent.color ?? "black"
    return computed
  }
  // Gradients and clips inherit from their definition tree. Keep this cache
  // separate from the style of each <use> instance.
  const sourceStyles = new WeakMap<Element, Style>()
  function sourceStyle(el: Element): Style {
    const cached = sourceStyles.get(el)
    if (cached) return cached
    const parent = el.parentNode
    const computed = style(el, parent?.nodeType === 1 ? sourceStyle(parent as Element) : {})
    sourceStyles.set(el, computed)
    return computed
  }
  function reference(id: string) {
    const match = /^(?:url\(\s*["']?#([^\s)"']+)["']?\s*\)|#([^\s]+))$/.exec(id)
    const el = match && byId.get(match[1] ?? match[2])
    if (!el) throw new SyntaxError("Unknown local SVG reference " + id)
    return el
  }
  return { root, hasText, style, sourceStyle, reference }
}
