// 集中状态与动作：设置、profiles、当前配置、运行状态、日志。
// 所有变更走这里的动作函数；组件通过 signal 响应更新。

import { platform as uiPlatform, signal } from "nsh";
import fs from "fs/promises";
import { join } from "path";
import { platform, run } from "process";
import {
  defaultSettings,
  exportProfile,
  importToml,
  listProfiles,
  loadProfile,
  loadSettings,
  logsDirectory,
  materializeRuntime,
  profileAddr,
  removeProfile,
  saveProfile,
  saveSettings,
  type SettingsData,
} from "./backend";
import { sampleProfile, newProxyTemplate, sanitizeName, validateProfile, type ProfileData } from "./model";
import {
  clearFrpcAutostart,
  createDetached,
  dataDirAbsolute,
  detectFrpcExe,
  findFrpcProcesses,
  setFrpcAutostart,
  terminatePids,
} from "./platform";

// ---------------------------------------------------------------------------
// 状态
// ---------------------------------------------------------------------------

export interface ProfileSummary {
  name: string;
  addr: string;
  port: number;
}

export interface Status {
  /** 本应用启动的 frpc 在运行。 */
  running: boolean;
  pid: number;
  /** 有独立运行的 frpc（开机自启或上次启动的）。 */
  external: boolean;
  externalPids: number[];
}

export interface LogLine {
  text: string;
  system: boolean;
}

export const settings = signal<SettingsData>({ ...defaultSettings });
export const profiles = signal<ProfileSummary[]>([]);
export const currentProfile = signal("default");
export const profileData = signal<ProfileData>({});
export const status = signal<Status>({ running: false, pid: 0, external: false, externalPids: [] });
export const saveNote = signal("");
export const dataDirDisplay = signal("");
export const logs = signal<LogLine[]>([]);

const LOG_MAX_LINES = 5000;
const SCAN_INTERVAL_MS = 3000;

// ---------------------------------------------------------------------------
// 日志
// ---------------------------------------------------------------------------

export function appendLog(lines: string[]): void {
  if (lines.length === 0) return;
  logs.update((prev) => {
    const next = [...prev, ...lines.map((text) => ({ text, system: text.startsWith("[系统]") }))];
    return next.length > LOG_MAX_LINES ? next.slice(next.length - LOG_MAX_LINES) : next;
  });
}

export function systemLog(line: string): void {
  appendLog([line]);
}

export function clearLogs(): void {
  logs.set([]);
}

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------

/** 开机后不久（用于判断「开机自启时自动连接」）。 */
async function bootedRecently(): Promise<boolean> {
  try {
    const { stdout } = await run(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "Write-Output ([int]((Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime).TotalMinutes)",
      ],
      { timeoutMs: 15_000 },
    );
    return parseInt(stdout.trim(), 10) < 5;
  } catch {
    return false;
  }
}

export async function boot(): Promise<void> {
  const s = await loadSettings();
  dataDirDisplay.set(await dataDirAbsolute());

  // frpc.exe 自动探测
  if (!s.frpcExe || !(await fileExists(s.frpcExe))) {
    const found = await detectFrpcExe().catch(() => "");
    if (found) s.frpcExe = found;
  }
  settings.set(s);

  let cur = s.currentProfile;
  try {
    await refreshProfiles();
    const names = profiles().map((p) => p.name);
    if (!names.includes(cur)) cur = names[0] ?? "default";
    currentProfile.set(cur);
    await reloadProfileData(cur);
  } catch (e) {
    if (uiPlatform.os === "web") {
      seedWebDemo();
    } else {
      systemLog(`[系统] 配置加载失败：${String((e as Error).message ?? e)}`);
    }
  }

  if (s.autostart && s.autoReconnect && (await bootedRecently())) {
    start(cur, { silent: true });
  }

  scanExternal().catch(() => {});
}

/** web 预览没有本地文件系统权限：装载演示数据展示界面。 */
function seedWebDemo(): void {
  const data = sampleProfile();
  data.serverAddr = "frps.example.com";
  data.serverPort = 7000;
  if (data.auth) data.auth.token = "";
  const web = newProxyTemplate("http");
  web.name = "nas-web";
  web.localPort = 5000;
  web.customDomains = ["nas.example.com"];
  const ssh = data.proxies![0];
  ssh.name = "home-ssh";
  ssh.localPort = 22;
  ssh.remotePort = 6022;
  const stcp = newProxyTemplate("stcp");
  stcp.name = "rdp-secure";
  stcp.localPort = 3389;
  stcp.secretKey = "open Sesame";
  data.proxies = [ssh, web, stcp];
  profiles.set([
    { name: "default", addr: data.serverAddr!, port: data.serverPort! },
    { name: "office", addr: "10.0.0.8", port: 7000 },
  ]);
  profileData.set(data);
}

async function fileExists(p: string): Promise<boolean> {
  try {
    const st = await fs.stat(p);
    return st.isFile();
  } catch {
    return false;
  }
}

export async function refreshProfiles(): Promise<void> {
  const names = await listProfiles();
  const out: ProfileSummary[] = [];
  for (const name of names) {
    const { addr, port } = await profileAddr(name);
    out.push({ name, addr, port });
  }
  profiles.set(out);
}

async function reloadProfileData(name: string): Promise<void> {
  const { data, error } = await loadProfile(name);
  if (error) {
    systemLog(`[系统] ${error}`);
    profileData.set({});
    return;
  }
  profileData.set(data!);
}

// ---------------------------------------------------------------------------
// profile 切换与增删改名
// ---------------------------------------------------------------------------

export async function switchProfile(name: string): Promise<void> {
  if (name === currentProfile()) return;
  currentProfile.set(name);
  const s = { ...settings(), currentProfile: name };
  settings.set(s);
  await saveSettings(s);
  saveNote.set("");
  await reloadProfileData(name);
}

/** 保存当前配置（每次修改立即落盘）。 */
export async function saveCurrent(): Promise<void> {
  const name = currentProfile();
  await saveProfile(name, profileData());
  const d = new Date();
  const hh = (n: number) => String(n).padStart(2, "0");
  saveNote.set(`已保存 ${hh(d.getHours())}:${hh(d.getMinutes())}:${hh(d.getSeconds())}`);
  // 侧栏地址可能变化
  const { addr, port } = await profileAddr(name);
  profiles.update((list) => list.map((p) => (p.name === name ? { ...p, addr, port } : p)));
  // frpc 独立自启指向它时，同步刷新启动文件
  const s = settings();
  if (s.frpcAutostart && s.frpcAutostartProfile === name) {
    await materializeRuntime(name).catch(() => {});
  }
}

export async function createProfile(name: string, copyFrom: string): Promise<void> {
  if (copyFrom) {
    const { data } = await loadProfile(copyFrom);
    if (!data) throw new Error(`配置 ${copyFrom} 不存在`);
    await saveProfile(name, data);
  } else {
    await saveProfile(name, {});
  }
  await refreshProfiles();
  await switchProfile(name);
}

export async function renameProfile(oldName: string, newName: string): Promise<void> {
  if (oldName === newName) return;
  const { data } = await loadProfile(oldName);
  if (!data) throw new Error(`配置 ${oldName} 不存在`);
  await saveProfile(newName, data);
  await removeProfile(oldName);
  if (oldName === currentProfile()) {
    currentProfile.set(newName);
    const s = { ...settings(), currentProfile: newName };
    settings.set(s);
    await saveSettings(s);
    profileData.set(data);
    saveNote.set("");
  }
  // frpc 独立自启指向旧名：同步改名
  const s = settings();
  if (s.frpcAutostartProfile === oldName) {
    const next = { ...s, frpcAutostartProfile: newName };
    settings.set(next);
    await saveSettings(next);
    if (next.frpcAutostart) {
      const exe = await resolveFrpcExe().catch(() => "");
      if (exe) {
        const toml = await materializeRuntime(newName).catch(() => "");
        if (toml) await setFrpcAutostart(exe, toml).catch(() => {});
      }
    }
  }
  await refreshProfiles();
}

export async function deleteProfile(name: string): Promise<void> {
  if (name === "default") throw new Error("default 配置不允许删除");
  await removeProfile(name);
  // frpc 独立自启指向它时一并注销
  const s = settings();
  if (s.frpcAutostartProfile === name) {
    await clearFrpcAutostart().catch(() => {});
    const next = { ...s, frpcAutostart: false, frpcAutostartProfile: "" };
    settings.set(next);
    await saveSettings(next);
  }
  await refreshProfiles();
}

export async function importTomlFile(srcPath: string, name: string): Promise<void> {
  await importToml(srcPath, name);
  await refreshProfiles();
  await switchProfile(name);
}

export async function exportTomlFile(name: string, dstPath: string): Promise<void> {
  await exportProfile(name, dstPath);
}

// ---------------------------------------------------------------------------
// frpc 进程管理
// ---------------------------------------------------------------------------

const managed = { pid: 0, profile: "" };

export async function resolveFrpcExe(): Promise<string> {
  const s = settings();
  if (s.frpcExe && (await fileExists(s.frpcExe))) return s.frpcExe;
  const found = await detectFrpcExe();
  if (found) {
    if (found !== s.frpcExe) {
      const next = { ...s, frpcExe: found };
      settings.set(next);
      await saveSettings(next);
    }
    return found;
  }
  throw new Error("找不到 frpc.exe，请在设置中指定路径");
}

function broadcastStatus(): void {
  const externalPids = external.list;
  status.set({
    running: managed.pid !== 0,
    pid: managed.pid,
    external: externalPids.length > 0,
    externalPids,
  });
}

const external = { list: [] as number[] };

/** 校验并启动一个 profile 的 frpc（分离进程，日志来自日志文件）。 */
export async function start(profile: string, opts: { silent?: boolean } = {}): Promise<void> {
  const fail = (msg: string) => {
    systemLog(`[系统] ${msg}`);
    if (!opts.silent) throw new Error(msg);
  };
  try {
    if (managed.pid !== 0) throw new Error("frpc 已在运行，请先停止再启动");
    if (external.list.length > 0) {
      throw new Error(
        "frpc 已作为独立进程运行（开机自启）。\n点「重启」可由本软件接管，或先「停止」再启动。",
      );
    }
    const exe = await resolveFrpcExe();
    const { data, error } = await loadProfile(profile);
    if (error || !data) throw new Error(error ?? `配置 ${profile} 不存在`);
    const errs = validateProfile(data);
    if (errs.length > 0) throw new Error("配置有误，无法启动：\n" + errs.join("\n"));
    const tomlPath = await materializeRuntime(profile);

    const pid = await createDetached(exe, ["-c", tomlPath]);
    // 稍候确认进程真的活着（frpc 配置错误会立刻退出）
    await sleep(500);
    const alive = await findFrpcProcesses(await logsDirectory(), 0);
    if (!alive.some((p) => p.pid === pid)) {
      throw new Error("frpc 启动后立即退出，请到日志页查看原因");
    }
    managed.pid = pid;
    managed.profile = profile;
    await startTail(profile);
    systemLog(`[系统] 已启动 frpc，profile = ${profile} (pid=${pid})`);
    broadcastStatus();
  } catch (e) {
    fail(String((e as Error).message ?? e));
  }
}

/** 停止：先本应用管理的进程，再独立运行的。 */
export async function stop(): Promise<void> {
  if (managed.pid !== 0) {
    await terminatePids([managed.pid]);
    stopTail();
    systemLog("[系统] 已停止 frpc");
    managed.pid = 0;
    managed.profile = "";
    broadcastStatus();
    scanExternal();
    return;
  }
  if (external.list.length > 0) {
    // 重新扫描再结束，避免旧 PID 已被系统复用而误杀无关进程
    const fresh = await findFrpcProcesses(await logsDirectory(), 0);
    const pids = fresh.map((p) => p.pid);
    await terminatePids(pids);
    if (pids.length > 0) {
      systemLog(`[系统] 已结束独立运行的 frpc (pid=${pids.join(",")})`);
    }
    external.list = [];
    broadcastStatus();
    scanExternal();
  }
}

export async function restart(profile: string): Promise<void> {
  await stop();
  await start(profile);
}

/** 以独立进程启动（不随本应用退出而结束；本应用只显示状态）。 */
export async function startDetached(profile: string): Promise<void> {
  if (managed.pid !== 0) throw new Error("frpc 正由本软件管理，请先「停止」后再以独立方式启动");
  if (external.list.length > 0) throw new Error("frpc 已在独立运行，无需重复启动");
  const exe = await resolveFrpcExe();
  const { data, error } = await loadProfile(profile);
  if (error || !data) throw new Error(error ?? `配置 ${profile} 不存在`);
  const errs = validateProfile(data);
  if (errs.length > 0) throw new Error("配置有误，无法启动：\n" + errs.join("\n"));
  const tomlPath = await materializeRuntime(profile);
  const pid = await createDetached(exe, ["-c", tomlPath]);
  systemLog(`[系统] frpc 已作为独立进程启动 (pid=${pid})，关闭本软件后仍会继续运行`);
  external.list = [pid];
  broadcastStatus();
}

// ---------------------------------------------------------------------------
// 独立 frpc 扫描（开机自启等）
// ---------------------------------------------------------------------------

let scanning = false;

export async function scanExternal(): Promise<void> {
  if (scanning) return;
  scanning = true;
  try {
    const found = await findFrpcProcesses(await logsDirectory(), 0);
    const pids = found.map((p) => p.pid);
    // 本应用启动的进程已退出
    if (managed.pid !== 0 && !pids.includes(managed.pid)) {
      stopTail();
      systemLog(`[系统] frpc 进程退出 (pid=${managed.pid})`);
      managed.pid = 0;
      managed.profile = "";
    }
    const ext = pids.filter((p) => p !== managed.pid);
    if (ext.join(",") !== external.list.join(",")) {
      if (ext.length > 0 && external.list.length === 0) {
        systemLog(`[系统] 检测到独立运行的 frpc (pid=${ext.join(",")})`);
      } else if (external.list.length > 0 && ext.length === 0) {
        systemLog("[系统] 独立运行的 frpc 已退出");
      }
      external.list = ext;
      broadcastStatus();
    }
  } finally {
    scanning = false;
  }
}

// ---------------------------------------------------------------------------
// 日志文件 tail（frpc 自身日志写入 logs/<profile>.log）
// ---------------------------------------------------------------------------

let tail: {
  profile: string;
  path: string;
  offset: number;
  partial: string;
  timer: ReturnType<typeof setInterval>;
} | null = null;

async function startTail(profile: string): Promise<void> {
  stopTail();
  const path = join(await logsDirectory(), `${sanitizeName(profile)}.log`);
  tail = {
    profile,
    path,
    offset: 0,
    partial: "",
    timer: setInterval(() => void pollTail(), 400),
  };
  void pollTail(true);
}

function stopTail(): void {
  if (tail) {
    clearInterval(tail.timer);
    tail = null;
  }
}

async function pollTail(first = false): Promise<void> {
  if (!tail) return;
  try {
    const raw = await fs.readFile(tail.path, "utf8").catch(() => null);
    if (raw === null) return;
    if (first) {
      // 只看本次启动之后写入的内容
      tail.offset = raw.length;
      return;
    }
    if (raw.length < tail.offset) {
      // 文件被轮转/清空
      tail.offset = 0;
      tail.partial = "";
    }
    const chunk = raw.slice(tail.offset);
    tail.offset = raw.length;
    if (!chunk) return;
    const text = tail.partial + chunk;
    const lines = text.split("\n");
    tail.partial = lines.pop() ?? "";
    appendLog(
      lines
        .map((l) => l.replace(/\r$/, ""))
        .filter((l) => l !== ""),
    );
  } catch {
    // 文件暂不可读，下个周期再试
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// 设置保存（含开机自启注册）
// ---------------------------------------------------------------------------

export interface SaveSettingsResult {
  autostartError: string;
  frpcAutostartError: string;
  suggestStartDetached: boolean;
}

export async function saveSettingsAction(v: SettingsData): Promise<SaveSettingsResult> {
  const res: SaveSettingsResult = { autostartError: "", frpcAutostartError: "", suggestStartDetached: false };
  const old = settings();

  // GUI 开机自启（系统启动项）
  if (v.autostart !== old.autostart) {
    try {
      const { Application } = await import("nsh/desktop");
      await Application.setLaunchAtLogin(v.autostart);
    } catch (e) {
      res.autostartError = String((e as Error).message ?? e);
    }
  }

  // frpc 独立开机自启（注册表 Run 项）：仅在开关变化时注册/注销
  if (v.frpcAutostart !== old.frpcAutostart) {
    if (!v.frpcAutostart) {
      try {
        await clearFrpcAutostart();
      } catch (e) {
        res.frpcAutostartError = String((e as Error).message ?? e);
      }
      v = { ...v, frpcAutostartProfile: "" };
    } else {
      let exe = v.frpcExe;
      if (!exe || !(await fileExists(exe))) exe = await detectFrpcExe();
      if (!exe) {
        res.frpcAutostartError = "找不到 frpc.exe，请先指定 frpc 路径";
        v = { ...v, frpcAutostart: false, frpcAutostartProfile: "" };
      } else {
        v = { ...v, frpcExe: exe, frpcAutostartProfile: currentProfile() };
        try {
          const tomlPath = await materializeRuntime(currentProfile());
          await setFrpcAutostart(exe, tomlPath);
          res.suggestStartDetached = true;
        } catch (e) {
          res.frpcAutostartError = String((e as Error).message ?? e);
          v = { ...v, frpcAutostart: false, frpcAutostartProfile: "" };
        }
      }
    }
  }

  settings.set(v);
  await saveSettings(v);
  return res;
}

// 周期扫描独立 frpc
let scanTimer: ReturnType<typeof setInterval> | null = null;

export function startScanLoop(): void {
  if (scanTimer) return;
  scanTimer = setInterval(() => void scanExternal(), SCAN_INTERVAL_MS);
}
