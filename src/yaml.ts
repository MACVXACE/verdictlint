// YAML access with positions. Nodes are read lazily; the document is never expanded to plain objects.

import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument, type Document, type Node, type Scalar, type YAMLMap } from "yaml";

export type { Node, Scalar, YAMLMap };
export { isMap, isScalar, isSeq };

export class Source {
  readonly doc: Document.Parsed;
  private readonly lines = new LineCounter();
  private readonly maps = new Map<Scalar, ((offset: number) => number) | null>();

  constructor(readonly text: string) {
    this.doc = parseDocument(text, { lineCounter: this.lines, strict: true, uniqueKeys: true, logLevel: "silent" });
  }

  position(offset: number): { line: number; column: number } {
    const p = this.lines.linePos(Math.max(0, Math.min(offset, this.text.length)));
    return { line: Math.max(1, p.line), column: Math.max(1, p.col) };
  }

  resolve(node: unknown): Node | null {
    let n = node;
    for (let i = 0; i < 10 && isAlias(n); i++) n = n.resolve(this.doc);
    return isMap(n) || isSeq(n) || isScalar(n) ? n : null;
  }

  get(node: unknown, key: string): Node | null {
    const m = this.resolve(node);
    if (!isMap(m)) return null;
    for (const p of m.items) if (isScalar(p.key) && String(p.key.value) === key) return this.resolve(p.value);
    return null;
  }

  entries(node: unknown): { key: string; keyNode: Scalar; value: Node | null }[] {
    const m = this.resolve(node);
    if (!isMap(m)) return [];
    const out = [];
    for (const p of m.items) if (isScalar(p.key)) out.push({ key: String(p.key.value), keyNode: p.key, value: this.resolve(p.value) });
    return out;
  }

  items(node: unknown): Node[] {
    const s = this.resolve(node);
    return isSeq(s) ? s.items.map((i) => this.resolve(i)).filter((i): i is Node => i !== null) : [];
  }

  string(node: unknown): string | null {
    const s = this.resolve(node);
    if (!isScalar(s) || s.value === null || s.value === undefined) return null;
    return typeof s.value === "string" ? s.value : (s.source ?? String(s.value));
  }

  /** Every scalar below a node. Each node is visited once, so aliases cannot blow up. */
  scalars(node: unknown): string[] {
    const out: string[] = [];
    const seen = new Set<unknown>();
    const stack: unknown[] = [node];
    while (stack.length > 0) {
      const n = this.resolve(stack.pop());
      if (n === null || seen.has(n)) continue;
      seen.add(n);
      if (isScalar(n)) out.push(String(n.value));
      else if (isMap(n)) for (const p of n.items) stack.push(p.value);
      else if (isSeq(n)) stack.push(...n.items);
    }
    return out;
  }

  /**
   * Maps offsets in a scalar's value to offsets in the file.
   * Exact for literal blocks and for flow scalars without escapes; otherwise null, and callers use the node start.
   */
  offsetMap(node: Scalar): ((offset: number) => number) | null {
    let map = this.maps.get(node);
    if (map === undefined) this.maps.set(node, map = this.computeMap(node));
    return map;
  }

  private computeMap(node: Scalar): ((offset: number) => number) | null {
    const range = node.range;
    if (!range || typeof node.value !== "string") return null;
    const [start, end] = range;
    if (node.type === "BLOCK_LITERAL") {
      const lines = node.value.split("\n");
      let at = this.text.indexOf("\n", start) + 1;
      if (at === 0) return null;
      const valueStarts: number[] = [];
      const fileStarts: number[] = [];
      let v = 0;
      for (const line of lines) {
        const eol = this.text.indexOf("\n", at);
        const raw = this.text.slice(at, eol < 0 ? this.text.length : eol).replace(/\r$/, "");
        if (line !== "" && !raw.endsWith(line)) return null;
        valueStarts.push(v);
        fileStarts.push(at + raw.length - line.length);
        v += line.length + 1;
        if (eol < 0) break;
        at = eol + 1;
      }
      return (offset) => {
        let lo = 0;
        let hi = valueStarts.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if ((valueStarts[mid] ?? 0) <= offset) lo = mid;
          else hi = mid - 1;
        }
        return (fileStarts[lo] ?? start) + offset - (valueStarts[lo] ?? 0);
      };
    }
    const quote = node.type === "PLAIN" ? 0 : 1;
    return this.text.slice(start + quote, start + quote + node.value.length) === node.value && end >= start ? (o) => start + quote + o : null;
  }
}
