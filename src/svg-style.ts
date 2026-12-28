import type { Element } from "@xmldom/xmldom"

export type SVGStyle = Record<string, string>
const inherited = [
  "color",
  "fill",
  "fill-opacity",
  "fill-rule",
  "clip-rule",
  "stroke",
  "stroke-opacity",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "font-size",
  "text-anchor",
  "visibility",
  "xml:space",
  "letter-spacing",
]
interface Declaration {
  key: string
  value: string
  important: boolean
}
function declarations(text: string): Declaration[] {
  const result: Declaration[] = []
  for (const entry of text.split(";")) {
    const i = entry.indexOf(":")
    if (i < 1) continue
    const key = entry.slice(0, i).trim().toLowerCase()
    const value = entry.slice(i + 1).trim()
    if (value)
      result.push({
        key,
        value: value.replace(/!\s*important\s*$/i, "").trim(),
        important: /!\s*important\s*$/i.test(value),
      })
  }
  return result
}

function selector(query: string) {
  const parts = query
    .trim()
    .replace(/\s*>\s*/g, ">")
    .split(/(>|\s+)/)
  if (parts.length > 31) throw new RangeError("Excessive SVG selector nesting")
  const tests: { direct: boolean; matches: (el: Element) => boolean }[] = []
  let priority = 0
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i]
    if (!/^(?:[\w-]+|\*)?(?:[.#][\w-]+|:root)*$/.test(part) || !part) return
    const name = /^[\w-]+/.exec(part)?.[0]
    const ids = part.match(/#[\w-]+/g) ?? []
    const classes = part.match(/\.[\w-]+/g) ?? []
    const root = part.includes(":root")
    priority += ids.length * 1e6 + (classes.length + Number(root)) * 1e3 + Number(!!name)
    tests.push({
      direct: parts[i - 1] === ">",
      matches(el) {
        if ((name && el.localName !== name) || (root && el.parentNode?.nodeType === 1)) return false
        if (!ids.every((id) => el.getAttribute("id") === id.slice(1))) return false
        if (!classes.length) return true
        const names = (el.getAttribute("class") ?? "").split(/\s+/)
        return classes.every((c) => names.includes(c.slice(1)))
      },
    })
  }
  return {
    priority,
    matches(el: Element) {
      let node: Element | null = el
      for (let i = tests.length - 1; i >= 0; i--) {
        const direct = i === tests.length - 1 || tests[i + 1].direct
        while (node && !tests[i].matches(node)) {
          if (direct) return false
          node = node.parentNode?.nodeType === 1 ? (node.parentNode as Element) : null
        }
        if (!node) return false
        node = node.parentNode?.nodeType === 1 ? (node.parentNode as Element) : null
      }
      return true
    },
  }
}

/** Cache the cascade on source elements, then inherit separately for each use instance. */
export function svgStyles(stylesheets: string[]) {
  const rules: { priority: number; matches: (el: Element) => boolean; values: Declaration[] }[] = []
  let weight = 0
  for (const sheet of stylesheets) {
    const css = sheet.replace(/\/\*[\s\S]*?\*\//g, "")
    // Treat at-rule blocks as a unit so media-specific styles stay scoped.
    let start = 0,
      open = 0,
      depth = 0
    for (let i = 0; i < css.length; i++) {
      if (css[i] === "{" && depth++ === 0) open = i
      else if (css[i] === ";" && depth === 0) start = i + 1
      else if (css[i] === "}" && depth && --depth === 0) {
        const group = css.slice(start, open).trim()
        start = i + 1
        if (group.startsWith("@")) continue
        const values = declarations(css.slice(open + 1, i))
        for (const query of group.split(",")) {
          if ((weight += query.length + values.length) > 65536 || rules.length >= 1024)
            throw new RangeError("Excessive SVG style rules")
          const entry = selector(query)
          if (entry) rules.push({ ...entry, values })
        }
      }
    }
  }
  const own = new WeakMap<Element, SVGStyle>()
  let budget = 2_000_000
  function cascade(el: Element) {
    const result: SVGStyle = Object.create(null)
    const priority: Record<string, number> = Object.create(null)
    for (const attr of Array.from(el.attributes)) result[attr.name] = attr.value
    function apply(values: Declaration[], rank: number) {
      if ((budget -= values.length) < 0) throw new RangeError("Excessive SVG style work")
      for (const { key, value, important } of values) {
        const level = rank + (important ? 1e12 : 0)
        if (level >= (priority[key] ?? 0)) {
          priority[key] = level
          result[key] = value
        }
      }
    }
    if ((budget -= rules.length) < 0) throw new RangeError("Excessive SVG style work")
    for (const rule of rules) if (rule.matches(el)) apply(rule.values, rule.priority)
    if (result.style) apply(declarations(result.style), 1e11)
    own.set(el, result)
    return result
  }
  return (el: Element, parent: SVGStyle) => {
    const out: SVGStyle = Object.create(null)
    for (const key of inherited) if (parent[key] !== undefined) out[key] = parent[key]
    const attrs = own.get(el) ?? cascade(el)
    for (const key of Object.keys(attrs)) {
      const value = attrs[key]
      if (value === "inherit" || (value === "unset" && inherited.includes(key))) {
        if (parent[key] !== undefined) out[key] = parent[key]
        else delete out[key]
      } else if (value === "initial" || value === "unset") delete out[key]
      else out[key] = value
    }
    return out
  }
}
