// TOML 解析与序列化（TOML 1.0 核心子集，datetime 按原文保留）。
// 为 frpc 配置设计：parse → 修改 → stringify 往返时，UI 未覆盖的字段原样保留。

export type TomlValue = string | number | boolean | TomlTable | TomlValue[] | TomlDatetime;
export interface TomlTable {
  [key: string]: TomlValue;
}

/** 解析时原样保留的日期时间字面量，序列化时按原文写出。 */
export class TomlDatetime {
  constructor(readonly raw: string) {}
}

export class TomlError extends Error {
  constructor(message: string, readonly line: number, readonly col: number) {
    super(`TOML 第 ${line + 1} 行第 ${col + 1} 列：${message}`);
  }
}

// ---------------------------------------------------------------------------
// 解析
// ---------------------------------------------------------------------------

const DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?(?=[\s,}\]]|$)|^\d{2}:\d{2}:\d{2}(?:\.\d+)?(?=[\s,}\]]|$)/;

export function parse(text: string): TomlTable {
  return new Parser(text).document();
}

/** [[a.b]] 在解析期间的内部形态。 */
class TableArray {
  readonly items: TomlTable[] = [];
}

/** 运行时判表：对象、非数组、非 datetime、非解析期表数组。 */
function isTable(v: unknown): v is TomlTable {
  return (
    v !== null &&
    typeof v === "object" &&
    !(v instanceof Array) &&
    !(v instanceof TomlDatetime) &&
    !(v instanceof TableArray)
  );
}

/** 解析期标记 inline table（其子表不可再扩展）。 */
const inlined = new WeakSet<object>();

class Parser {
  private pos = 0;
  private root: TomlTable = {};
  private table = this.root;
  /** 已显式定义的表头（[a.b]），用于重复定义报错。 */
  private readonly defined = new Set<string>();

  constructor(private readonly src: string) {}

  // -- 基础 ---------------------------------------------------------------

  private error(message: string, pos = this.pos): never {
    const upto = this.src.slice(0, pos);
    const line = upto.split("\n").length - 1;
    const col = pos - (upto.lastIndexOf("\n") + 1);
    throw new TomlError(message, line, col);
  }

  private eof(): boolean {
    return this.pos >= this.src.length;
  }

  private peek(): string {
    return this.src[this.pos] ?? "";
  }

  private next(): string {
    return this.src[this.pos++] ?? "";
  }

  private skipWs(): void {
    while (this.peek() === " " || this.peek() === "\t") this.pos++;
  }

  private skipComment(): void {
    if (this.peek() === "#") {
      while (!this.eof() && this.peek() !== "\n") this.pos++;
    }
  }

  private skipBlank(): void {
    for (;;) {
      this.skipWs();
      this.skipComment();
      if (this.peek() === "\r") this.pos++;
      if (this.peek() === "\n") this.pos++;
      else break;
    }
  }

  private expectLineEnd(): void {
    this.skipWs();
    this.skipComment();
    if (this.eof()) return;
    if (this.peek() === "\r") this.pos++;
    if (this.peek() === "\n") this.pos++;
    else this.error("期望行尾");
  }

  // -- 文档 ---------------------------------------------------------------

  document(): TomlTable {
    this.skipBlank();
    while (!this.eof()) {
      if (this.peek() === "[") {
        this.parseTableHeader();
      } else {
        this.parseKeyValue(this.table);
      }
      this.expectLineEnd();
      this.skipBlank();
    }
    return normalize(this.root) as TomlTable;
  }

  private parseTableHeader(): void {
    this.pos++; // [
    const arrayOfTables = this.peek() === "[";
    if (arrayOfTables) this.pos++;
    const path = this.parseKeyPath();
    if (this.peek() !== "]") this.error("期望 ]");
    this.pos++;
    if (arrayOfTables) {
      if (this.peek() !== "]") this.error("期望 ]]");
      this.pos++;
    }
    this.skipWs();
    this.skipComment();

    const key = path[path.length - 1];
    const parent = this.navigate(path.slice(0, -1));
    if (arrayOfTables) {
      const existing = parent[key];
      if (existing === undefined) parent[key] = new TableArray() as unknown as TomlValue;
      else if (!(existing instanceof TableArray)) this.error(`[${path.join(".")}] 已被定义为其他类型`);
      const fresh: TomlTable = {};
      (parent[key] as unknown as TableArray).items.push(fresh);
      this.table = fresh;
    } else {
      if (this.defined.has(path.join("\u0000"))) this.error(`[${path.join(".")}] 重复定义`);
      const existing = parent[key];
      if (existing === undefined) parent[key] = {};
      else if (!isTable(existing)) this.error(`[${path.join(".")}] 已被定义为其他类型`);
      this.table = parent[key] as TomlTable;
      this.defined.add(path.join("\u0000"));
    }
  }

  /** 从 root 沿 path 逐级进入表，缺失的中间表补建。 */
  private navigate(path: string[]): TomlTable {
    let node = this.root;
    for (const part of path) {
      const next = node[part];
      if (next instanceof TableArray) {
        const last = next.items[next.items.length - 1];
        if (!last) this.error("表数组为空");
        node = last;
      } else if (isTable(next)) {
        node = next;
      } else if (next === undefined) {
        const fresh: TomlTable = {};
        node[part] = fresh;
        node = fresh;
      } else {
        this.error("表头与已存在的键冲突");
      }
    }
    return node;
  }

  private parseKeyValue(target: TomlTable): void {
    const path = this.parseKeyPath();
    this.skipWs();
    if (this.peek() !== "=") this.error("期望 =");
    this.pos++;
    this.skipWs();
    const value = this.parseValue();
    const node = this.assignDotted(target, path);
    const key = path[path.length - 1];
    if (node[key] !== undefined) this.error(`键 ${path.join(".")} 重复定义`);
    node[key] = value;
  }

  /** dotted key（a.b.c = v）逐级建表；inline table 内的中间表不可再扩展。 */
  private assignDotted(target: TomlTable, path: string[]): TomlTable {
    let node = target;
    for (const part of path.slice(0, -1)) {
      const next = node[part];
      if (next === undefined) {
        const fresh: TomlTable = {};
        node[part] = fresh;
        node = fresh;
      } else if (isTable(next) && !inlined.has(next)) {
        node = next;
      } else {
        this.error(`键 ${path.join(".")} 冲突`);
      }
    }
    return node;
  }

  private parseKeyPath(): string[] {
    const parts: string[] = [this.parseKey()];
    for (;;) {
      this.skipWs();
      if (this.peek() !== ".") break;
      this.pos++;
      this.skipWs();
      parts.push(this.parseKey());
    }
    return parts;
  }

  private parseKey(): string {
    const c = this.peek();
    if (c === '"') return this.parseBasicString();
    if (c === "'") return this.parseLiteralString();
    const start = this.pos;
    while (!this.eof() && /[A-Za-z0-9_-]/.test(this.peek())) this.pos++;
    if (this.pos === start) this.error("期望键名");
    return this.src.slice(start, this.pos);
  }

  // -- 值 -----------------------------------------------------------------

  private parseValue(): TomlValue {
    const c = this.peek();
    if (c === '"') return this.parseBasicString();
    if (c === "'") return this.parseLiteralString();
    if (c === "[") return this.parseArray();
    if (c === "{") return this.parseInlineTable();
    if (c === "t" || c === "f") return this.parseBool();
    return this.parseNumberOrDatetime();
  }

  private parseBool(): boolean {
    if (this.src.startsWith("true", this.pos)) {
      this.pos += 4;
      return true;
    }
    if (this.src.startsWith("false", this.pos)) {
      this.pos += 5;
      return false;
    }
    return this.error("期望布尔值");
  }

  private parseNumberOrDatetime(): TomlValue {
    const rest = this.src.slice(this.pos);
    const dt = DATETIME_RE.exec(rest);
    if (dt) {
      this.pos += dt[0].length;
      return new TomlDatetime(dt[0]);
    }
    const m =
      /^[+-]?(?:0[xX][0-9A-Fa-f_]+|0[oO][0-7_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?|inf|nan)/.exec(
        rest,
      );
    if (!m) this.error("无法识别的值");
    const raw = m[0];
    this.pos += raw.length;
    if (/^0[xX]/.test(raw)) return parseInt(raw.replace(/_/g, ""), 16);
    if (/^0[oO]/.test(raw)) return parseInt(raw.replace(/_/g, ""), 8);
    if (/^0[bB]/.test(raw)) return parseInt(raw.replace(/_/g, ""), 2);
    if (raw === "inf" || raw === "+inf") return Infinity;
    if (raw === "-inf") return -Infinity;
    if (raw === "nan" || raw === "+nan" || raw === "-nan") return NaN;
    return /[.eE]/.test(raw) ? parseFloat(raw.replace(/_/g, "")) : parseInt(raw.replace(/_/g, ""), 10);
  }

  private parseBasicString(): string {
    if (this.src.startsWith('"""', this.pos)) return this.parseMultiline('"', true);
    this.pos++; // "
    let out = "";
    for (;;) {
      if (this.eof()) this.error("字符串未闭合");
      const c = this.next();
      if (c === '"') return out;
      if (c === "\n") this.error("字符串不允许换行");
      if (c === "\\") out += this.parseEscape();
      else out += c;
    }
  }

  private parseLiteralString(): string {
    if (this.src.startsWith("'''", this.pos)) return this.parseMultiline("'", false);
    this.pos++; // '
    const start = this.pos;
    for (;;) {
      if (this.eof()) this.error("字符串未闭合");
      const c = this.next();
      if (c === "'") return this.src.slice(start, this.pos - 1);
      if (c === "\n") this.error("字符串不允许换行");
    }
  }

  private parseMultiline(quote: string, escapes: boolean): string {
    this.pos += 3;
    // 紧随定界符的首个换行被忽略
    if (this.src.startsWith("\r\n", this.pos)) this.pos += 2;
    else if (this.peek() === "\n") this.pos++;
    let out = "";
    for (;;) {
      if (this.eof()) this.error("多行字符串未闭合");
      if (this.src.startsWith(quote.repeat(3), this.pos)) {
        // 定界符前最多允许出现两个引号（TOML 1.0）
        let extra = 0;
        while (extra < 2 && this.src[this.pos + 3] === quote) extra++;
        out += quote.repeat(extra);
        this.pos += 3 + extra;
        return out;
      }
      const c = this.next();
      if (c === "\\" && escapes) {
        if (/[ \t\r\n]/.test(this.peek())) {
          // 行尾反斜杠：剔除其后所有空白与换行
          while (/[ \t\r\n]/.test(this.peek())) this.pos++;
        } else {
          out += this.parseEscape();
        }
      } else {
        out += c;
      }
    }
  }

  private parseEscape(): string {
    if (this.eof()) this.error("转义序列不完整");
    const c = this.next();
    switch (c) {
      case "b":
        return "\b";
      case "t":
        return "\t";
      case "n":
        return "\n";
      case "f":
        return "\f";
      case "r":
        return "\r";
      case '"':
        return '"';
      case "\\":
        return "\\";
      case "u":
      case "U":
        return this.parseUnicode(c === "u" ? 4 : 8);
      default:
        return this.error(`无效的转义字符 \\${c}`);
    }
  }

  private parseUnicode(len: number): string {
    const hex = this.src.slice(this.pos, this.pos + len);
    if (hex.length < len || !/^[0-9A-Fa-f]+$/.test(hex)) this.error("无效的 Unicode 转义");
    if (/^[dD][89abAB]/.test(hex) || /^[eEfF][fF]/.test(hex)) this.error("不允许单独的代理对");
    this.pos += len;
    return String.fromCodePoint(parseInt(hex, 16));
  }

  private parseArray(): TomlValue[] {
    this.pos++; // [
    const out: TomlValue[] = [];
    for (;;) {
      this.skipWs();
      this.skipComment();
      if (this.eof()) this.error("数组未闭合");
      if (this.peek() === "]") {
        this.pos++;
        return out;
      }
      out.push(this.parseValue());
      this.skipWs();
      this.skipComment();
      if (this.peek() === ",") {
        this.pos++;
      } else if (this.peek() === "]") {
        this.pos++;
        return out;
      } else {
        this.error("期望 , 或 ]");
      }
    }
  }

  private parseInlineTable(): TomlValue {
    this.pos++; // {
    const out: TomlTable = {};
    inlined.add(out);
    this.skipWs();
    if (this.peek() === "}") {
      this.pos++;
      return out;
    }
    for (;;) {
      this.skipWs();
      this.parseKeyValue(out);
      this.skipWs();
      if (this.peek() === ",") {
        this.pos++;
        continue;
      }
      if (this.peek() === "}") {
        this.pos++;
        inlined.delete(out);
        return out;
      }
      this.error("期望 , 或 }");
    }
  }
}

/** 把解析期的 TableArray 归一成普通数组（UI 直接以数组操作）。 */
function normalize(value: TomlValue): TomlValue {
  if (value instanceof TableArray) {
    const items = value.items.map(normalize) as TomlTable[];
    return items;
  }
  if (isTable(value)) {
    for (const [k, x] of Object.entries(value)) value[k] = normalize(x);
    return value;
  }
  if (value instanceof Array) {
    for (let i = 0; i < value.length; i++) value[i] = normalize(value[i]);
    return value;
  }
  return value;
}

// ---------------------------------------------------------------------------
// 序列化
// ---------------------------------------------------------------------------

const BARE_KEY_RE = /^[A-Za-z0-9_-]+$/;

function formatKey(key: string): string {
  return BARE_KEY_RE.test(key) ? key : formatString(key);
}

export function formatString(s: string): string {
  let out = '"';
  for (const ch of s) {
    switch (ch) {
      case '"':
        out += '\\"';
        break;
      case "\\":
        out += "\\\\";
        break;
      case "\b":
        out += "\\b";
        break;
      case "\t":
        out += "\\t";
        break;
      case "\n":
        out += "\\n";
        break;
      case "\f":
        out += "\\f";
        break;
      case "\r":
        out += "\\r";
        break;
      default:
        if (ch < " ") out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
        else out += ch;
    }
  }
  return out + '"';
}

function formatValue(v: TomlValue): string {
  if (v instanceof TomlDatetime) return v.raw;
  if (typeof v === "string") return formatString(v);
  if (typeof v === "boolean") return String(v);
  if (typeof v === "number") {
    if (Number.isNaN(v)) return "nan";
    if (!Number.isFinite(v)) return v > 0 ? "inf" : "-inf";
    return String(v);
  }
  if (v instanceof Array) {
    const parts = v.map((x) => formatValue(x));
    return parts.length === 0 ? "[]" : `[ ${parts.join(", ")} ]`;
  }
  const entries = Object.entries(v).map(([k, x]) => `${formatKey(k)} = ${formatValue(x)}`);
  return entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
}

/** 剔除空字符串 / 空表 / 空数组（保留 false、0 等有意义的值）。 */
export function clean(value: TomlValue): TomlValue {
  if (value instanceof TomlDatetime) return value;
  if (isTable(value)) {
    const out: TomlTable = {};
    for (const [k, x] of Object.entries(value)) {
      const c = clean(x);
      if (!isEmptyValue(c)) out[k] = c;
    }
    return out;
  }
  if (value instanceof Array) {
    return value.map((x) => clean(x)).filter((x) => !isEmptyValue(x));
  }
  return value;
}

export function isEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === "string") return v === "";
  if (isTable(v)) return Object.keys(v).length === 0;
  if (v instanceof Array) return v.length === 0;
  return false;
}

/** 顶层对象 → TOML 文本：先清空值，标量先出，随后 [子表] 与 [[表数组]]。 */
export function stringify(table: TomlTable): string {
  const out: string[] = [];
  emitTable(clean(table) as TomlTable, [], out, { isRoot: true, array: false });
  return out.join("");
}

function emitTable(
  table: TomlTable,
  path: string[],
  out: string[],
  parent: { isRoot?: boolean; array?: boolean },
): void {
  const isRoot = parent.isRoot === true;
  const array = parent.array === true;
  const scalars: string[] = [];
  const subTables: [string, TomlTable][] = [];
  const tableArrays: [string, TomlTable[]][] = [];

  for (const [key, value] of Object.entries(table)) {
    if (isTable(value)) {
      if (!isEmptyValue(value)) subTables.push([key, value]);
    } else if (value instanceof Array) {
      if (value.length === 0) continue;
      const tables = value.filter((x) => isTable(x));
      if (tables.length === value.length) tableArrays.push([key, value as TomlTable[]]);
      else scalars.push(`${formatKey(key)} = ${formatValue(value)}`);
    } else if (!isEmptyValue(value)) {
      scalars.push(`${formatKey(key)} = ${formatValue(value)}`);
    }
  }

  if (path.length > 0) {
    if (!isRoot && scalars.length === 0 && subTables.length === 0 && tableArrays.length === 0) return;
    const head = path.map(formatKey).join(".");
    out.push(array ? `[[${head}]]\n` : `[${head}]\n`);
  }
  if (isRoot && scalars.length === 0 && subTables.length === 0 && tableArrays.length === 0) {
    out.push("# （空配置）\n");
    return;
  }

  for (const line of scalars) out.push(line + "\n");
  if (scalars.length > 0 && (subTables.length > 0 || tableArrays.length > 0)) out.push("\n");

  subTables.forEach(([key, sub], i) => {
    emitTable(sub, [...path, key], out, { array: false });
    if (i < subTables.length - 1 || tableArrays.length > 0) out.push("\n");
  });
  for (const [key, items] of tableArrays) {
    for (const item of items) {
      emitTable(item, [...path, key], out, { array: true });
      out.push("\n");
    }
  }
}
