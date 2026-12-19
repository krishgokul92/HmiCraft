/**
 * Arithmetic for numeric Inspector fields (07 § 7.6 "Scrubbing": fields accept `120/2`).
 * A small recursive-descent parser: numbers, + - * /, parentheses and unary minus. No eval.
 */
export function evalArithmetic(input: string): number | null {
  const s = input.replace(/\s+/g, '');
  let i = 0;

  const peek = () => s[i];

  function number(): number | null {
    const m = /^(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?/.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  }

  function factor(): number | null {
    const c = peek();
    if (c === '-') {
      i++;
      const v = factor();
      return v === null ? null : -v;
    }
    if (c === '+') {
      i++;
      return factor();
    }
    if (c === '(') {
      i++;
      const v = expr();
      if (v === null || peek() !== ')') return null;
      i++;
      return v;
    }
    return number();
  }

  function term(): number | null {
    let v = factor();
    while (v !== null && (peek() === '*' || peek() === '/')) {
      const op = s[i++];
      const r = factor();
      if (r === null) return null;
      v = op === '*' ? v * r : v / r;
    }
    return v;
  }

  function expr(): number | null {
    let v = term();
    while (v !== null && (peek() === '+' || peek() === '-')) {
      const op = s[i++];
      const r = term();
      if (r === null) return null;
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }

  if (s.length === 0) return null;
  const v = expr();
  if (v === null || i !== s.length || !Number.isFinite(v)) return null;
  return v;
}
