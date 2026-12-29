// profile 数据模型：类型、模板、清洗与启动前校验（对应旧版 Go profile.go / types.ts）。
// 未知字段（plugin、healthCheck、tcpMux 等）保留在索引签名里，编辑已知字段时不要重建整个对象。

export interface ProxyTransport {
  useEncryption?: boolean;
  useCompression?: boolean;
  [k: string]: unknown;
}

export interface ProxyEntry {
  name: string;
  type: string;
  localIP?: string;
  localPort?: number;
  remotePort?: number;
  customDomains?: string[];
  subdomain?: string;
  httpUser?: string;
  httpPassword?: string;
  hostHeaderRewrite?: string;
  secretKey?: string;
  group?: string;
  groupKey?: string;
  transport?: ProxyTransport;
  [k: string]: unknown;
}

export interface ProfileData {
  serverAddr?: string;
  serverPort?: number;
  user?: string;
  loginFailExit?: boolean;
  auth?: { method?: string; token?: string; user?: string } & Record<string, unknown>;
  transport?: {
    protocol?: string;
    tls?: { enable?: boolean } & Record<string, unknown>;
    heartbeatInterval?: number;
    heartbeatTimeout?: number;
    poolCount?: number;
  } & Record<string, unknown>;
  log?: { level?: string; maxDays?: number; to?: string } & Record<string, unknown>;
  webServer?: { addr?: string; port?: number; user?: string; password?: string } & Record<string, unknown>;
  proxies?: ProxyEntry[];
  [k: string]: unknown;
}

// 代理类型分组
export const PROXY_TYPES = ["tcp", "udp", "http", "https", "stcp", "sudp", "xtcp"] as const;
export const WEB_TYPES = ["http", "https"];
export const SECRET_TYPES = ["stcp", "sudp", "xtcp"];
export const GROUP_TYPES = ["tcp", "udp", "stcp", "sudp", "xtcp"];
export const TRANSPORT_PROTOCOLS = ["tcp", "kcp", "quic", "websocket", "wss"];
export const LOG_LEVELS = ["trace", "debug", "info", "warn", "error"];

/** 新建 profile 的默认模板（未启用 webServer；TLS 默认开启）。 */
export function newEmptyProfile(): ProfileData {
  return {
    serverAddr: "127.0.0.1",
    serverPort: 7000,
    loginFailExit: false,
    auth: { method: "token", token: "" },
    transport: {
      protocol: "tcp",
      tls: { enable: true },
      heartbeatInterval: 30,
      heartbeatTimeout: 90,
    },
    log: { level: "info", maxDays: 3 },
    proxies: [],
  };
}

/** 首次打开缺失 profile 时给出的示例内容。 */
export function sampleProfile(): ProfileData {
  const data = newEmptyProfile();
  const proxy = newProxyTemplate("tcp");
  proxy.name = "proxy_1";
  data.proxies = [proxy];
  return data;
}

/** 新代理的默认字段集合。 */
export function newProxyTemplate(proxyType: string): ProxyEntry {
  const base: ProxyEntry = {
    name: "new_proxy",
    type: proxyType,
    localIP: "127.0.0.1",
    localPort: 80,
    transport: { useEncryption: false, useCompression: false },
  };
  if (proxyType === "tcp" || proxyType === "udp") base.remotePort = 6000;
  else if (WEB_TYPES.includes(proxyType)) base.customDomains = [];
  else if (SECRET_TYPES.includes(proxyType)) base.secretKey = "";
  return base;
}

/** profile 名清洗为安全文件名。 */
export function sanitizeName(name: string): string {
  const s = (name || "").replace(/[\\/:*?"<>|]/g, "_").trim();
  return s || "default";
}

/** 深拷贝（保留任意对象形状，供对话框编辑草稿使用）。 */
export function deepClone<T>(v: T): T {
  return deepWalk(v) as T;
}

function deepWalk(v: unknown): unknown {
  if (v === null || v === undefined || typeof v !== "object") return v;
  if (v instanceof Array) return v.map(deepWalk);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = deepWalk(x);
  return out;
}

export function toInt(v: unknown, def = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === "string") {
    const n = parseInt(v.trim(), 10);
    if (Number.isFinite(n)) return n;
  }
  return def;
}

export function toBool(v: unknown, def = false): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return ["1", "true", "yes", "on"].includes(v.trim().toLowerCase());
  return def;
}

/** toml 值 → 输入框显示文本（数组逗号连接）。 */
export function entryValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map((x) => String(x)).join(", ");
  if (typeof v === "object") return "";
  return String(v);
}

/** 逗号分隔输入 → 去空白列表。 */
export function splitList(s: string): string[] {
  return (s || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

/** 代理条目在「对外」列的摘要。 */
export function formatExpose(p: ProxyEntry): string {
  const type = p.type ?? "";
  if (type === "tcp" || type === "udp") return `:${p.remotePort ?? ""}`;
  if (type === "http" || type === "https") {
    const domains = Array.isArray(p.customDomains) ? p.customDomains.join(", ") : "";
    return domains + (p.subdomain ? (domains ? " / " : "") + p.subdomain : "");
  }
  if (SECRET_TYPES.includes(type)) return "密钥通道";
  return "";
}

/** 顶层模板打底合并：补齐缺键，保留模板之外的顶层字段。 */
export function mergeTemplate(data: ProfileData): ProfileData {
  const tpl = newEmptyProfile();
  const merged: ProfileData = {};
  for (const key of Object.keys(tpl) as (keyof ProfileData)[]) {
    if (key === "proxies") continue;
    const dv = tpl[key];
    if (dv && typeof dv === "object" && !Array.isArray(dv)) {
      merged[key] = { ...(dv as object), ...((data[key] as object) ?? {}) } as never;
    } else if (data[key] !== undefined) {
      merged[key] = data[key] as never;
    } else {
      merged[key] = dv as never;
    }
  }
  for (const [key, value] of Object.entries(data)) {
    if (key === "proxies" || merged[key] !== undefined) continue;
    merged[key] = value as never;
  }
  const proxies = Array.isArray(data.proxies) ? data.proxies : [];
  merged.proxies = proxies.filter((p) => p && typeof p === "object" && !Array.isArray(p));
  return merged;
}

/** 启动前校验，返回错误列表（空表示通过）。 */
export function validateProfile(data: ProfileData): string[] {
  const errs: string[] = [];
  if (!String(data.serverAddr ?? "").trim()) errs.push("服务器地址（serverAddr）不能为空");
  const port = toInt(data.serverPort, 0);
  if (port <= 0 || port >= 65536) errs.push("服务器端口（serverPort）必须是 1-65535 的整数");

  const proxies = Array.isArray(data.proxies) ? data.proxies : [];
  const seenNames = new Set<string>();
  const seenRemote = new Map<number, string>();
  proxies.forEach((proxy, i) => {
    const ptype = proxy.type || "tcp";
    const name = String(proxy.name ?? "").trim();
    const tag = `代理 #${i + 1}${name ? `（${name}）` : ""}`;
    if (!name) errs.push(`${tag}：名称不能为空`);
    else if (seenNames.has(name)) errs.push(`${tag}：名称与其它代理重复`);
    else seenNames.add(name);

    if (proxy.localPort !== undefined && !proxy.plugin) {
      const lp = toInt(proxy.localPort, 0);
      if (lp <= 0 || lp >= 65536) errs.push(`${tag}：本地端口无效`);
    }
    if (ptype === "tcp" || ptype === "udp") {
      const rp = toInt(proxy.remotePort, 0);
      if (rp <= 0 || rp >= 65536) errs.push(`${tag}：tcp/udp 代理必须填写有效的远程端口`);
      else if (seenRemote.has(rp)) errs.push(`${tag}：远程端口 ${rp} 与代理（${seenRemote.get(rp)}）重复`);
      else seenRemote.set(rp, name || `#${i + 1}`);
    }
  });
  return errs;
}
