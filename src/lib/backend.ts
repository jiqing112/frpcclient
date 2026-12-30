// 持久化层：settings.json 与 profiles/*.toml 的读写。
// 便携模式：数据目录是相对根 "."（exe 同目录，跟随程序）；
// 目录不可写时由 platform.dataDir() 回退到系统数据目录。

import fs from "fs/promises";
import { join } from "path";
import { parse, stringify, type TomlTable } from "./toml";
import {
  mergeTemplate,
  newEmptyProfile,
  sampleProfile,
  sanitizeName,
  type ProfileData,
} from "./model";
import { dataDir, dataDirAbsolute } from "./platform";

// ---------------------------------------------------------------------------
// settings.json（沿用旧版下划线键名）
// ---------------------------------------------------------------------------

export interface SettingsData {
  frpcExe: string;
  currentProfile: string;
  minimizeToTray: boolean;
  autostart: boolean;
  autoReconnect: boolean;
  stopOnExit: boolean;
  frpcAutostart: boolean;
  frpcAutostartProfile: string;
}

export const defaultSettings: SettingsData = {
  frpcExe: "",
  currentProfile: "default",
  minimizeToTray: true,
  autostart: false,
  autoReconnect: true,
  stopOnExit: true,
  frpcAutostart: false,
  frpcAutostartProfile: "",
};

async function settingsPath(): Promise<string> {
  return join(await dataDir(), "settings.json");
}

export async function loadSettings(): Promise<SettingsData> {
  const raw = await fs.readFile(await settingsPath(), "utf8").catch(() => null);
  if (!raw) return { ...defaultSettings };
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { ...defaultSettings };
  }
  if (!m || typeof m !== "object") return { ...defaultSettings };
  const str = (k: string) => (typeof m[k] === "string" ? (m[k] as string) : "");
  const bool = (k: string) => m[k] === true;
  return {
    frpcExe: str("frpc_exe"),
    currentProfile: str("current_profile"),
    minimizeToTray: bool("minimize_to_tray"),
    autostart: bool("autostart"),
    autoReconnect: bool("auto_reconnect"),
    stopOnExit: bool("stop_on_exit"),
    frpcAutostart: bool("frpc_autostart"),
    frpcAutostartProfile: str("frpc_autostart_profile"),
  };
}

export async function saveSettings(v: SettingsData): Promise<void> {
  const body = {
    frpc_exe: v.frpcExe,
    current_profile: v.currentProfile,
    minimize_to_tray: v.minimizeToTray,
    autostart: v.autostart,
    auto_reconnect: v.autoReconnect,
    stop_on_exit: v.stopOnExit,
    frpc_autostart: v.frpcAutostart,
    frpc_autostart_profile: v.frpcAutostartProfile,
  };
  await fs.mkdir(await dataDir(), { recursive: true });
  await fs.writeFile(await settingsPath(), JSON.stringify(body, null, 2));
}

// ---------------------------------------------------------------------------
// profiles/*.toml
// ---------------------------------------------------------------------------

async function profilesDir(): Promise<string> {
  return join(await dataDir(), "profiles");
}

async function logsDir(): Promise<string> {
  return join(await dataDir(), "logs");
}

/** 日志目录的绝对路径（frpc 命令行、外部进程识别、打开目录用）。 */
export async function logsDirectory(): Promise<string> {
  return join(await dataDirAbsolute(), "logs");
}

async function profilePath(name: string): Promise<string> {
  return join(await profilesDir(), `${sanitizeName(name)}.toml`);
}

/** frpc 自身日志文件的绝对路径（frpc 要求 log.to 是绝对路径）。 */
async function frpcLogPath(name: string): Promise<string> {
  return join(await dataDirAbsolute(), "logs", `${sanitizeName(name)}.log`);
}

/** 列出全部 profile 名（保证 default 存在）。 */
export async function listProfiles(): Promise<string[]> {
  const dir = await profilesDir();
  await fs.mkdir(dir, { recursive: true });
  let entries: string[] = [];
  try {
    const dirents = await fs.readdir(dir);
    entries = dirents.filter((f) => f.toLowerCase().endsWith(".toml")).map((f) => f.slice(0, -5));
  } catch {
    entries = [];
  }
  if (!entries.includes("default")) {
    await saveProfile("default", newEmptyProfile());
    entries.push("default");
  }
  return entries.sort();
}

/** 读取一个 profile；缺失时返回带示例代理的模板，解析失败返回错误信息。 */
export async function loadProfile(name: string): Promise<{ data?: ProfileData; error?: string }> {
  const path = await profilePath(name);
  const raw = await fs.readFile(path, "utf8").catch(() => null);
  if (raw === null) return { data: sampleProfile() };
  let table: TomlTable;
  try {
    table = parse(raw);
  } catch (e) {
    return { error: `无法解析 ${path}：${(e as Error).message}` };
  }
  return { data: mergeTemplate(table as ProfileData) };
}

/** 写入 profile（先剔除空值）。 */
export async function saveProfile(name: string, data: ProfileData): Promise<void> {
  await fs.mkdir(await profilesDir(), { recursive: true });
  await fs.writeFile(await profilePath(name), stringify(data as TomlTable));
}

export async function removeProfile(name: string): Promise<void> {
  await fs.unlink(await profilePath(name)).catch(() => {});
}

/** 读取配置里的 frps 地址（侧栏用）。 */
export async function profileAddr(name: string): Promise<{ addr: string; port: number }> {
  const { data, error } = await loadProfile(name);
  if (error || !data) return { addr: "", port: 0 };
  return { addr: String(data.serverAddr ?? ""), port: Number(data.serverPort ?? 0) };
}

/** 导入一个 toml 文件为新 profile。 */
export async function importToml(srcPath: string, name: string): Promise<void> {
  const raw = await fs.readFile(srcPath, "utf8");
  const table = parse(raw);
  await saveProfile(name, table as ProfileData);
}

/** 导出 profile 到指定路径。 */
export async function exportProfile(name: string, dstPath: string): Promise<void> {
  const { data } = await loadProfile(name);
  if (!data) throw new Error(`配置 ${name} 不存在`);
  await fs.writeFile(dstPath, stringify(data as TomlTable));
}

/** 把 profile 落成实际喂给 frpc 的 toml（logs 目录下），并把 frpc 日志重定向到 logs 目录。 */
export async function materializeRuntime(name: string): Promise<string> {
  const { data, error } = await loadProfile(name);
  if (error || !data) throw new Error(error ?? `配置 ${name} 不存在`);
  const logTo = await frpcLogPath(name);
  const log = (data.log ??= {});
  log.to = logTo;
  const outDir = await logsDir();
  await fs.mkdir(outDir, { recursive: true });
  const outPath = join(outDir, `${sanitizeName(name)}.runtime.toml`);
  await fs.writeFile(outPath, stringify(data as TomlTable));
  // frpc 的 -c 参数与注册表自启需要绝对路径
  return join(await dataDirAbsolute(), "logs", `${sanitizeName(name)}.runtime.toml`);
}
