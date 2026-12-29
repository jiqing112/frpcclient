// 操作系统层：路径、PowerShell/WMI 进程操作、注册表自启、frpc.exe 探测。
// 仅面向 Windows 10/11 设计（与旧版一致）；其余平台只是不可用，不会误操作。

import process from "process";
import { join } from "path";
import { run } from "process";

/** 应用数据目录（与旧版 Python/Go 版一致：%APPDATA%\frpcclient）。 */
export function dataDir(): string {
  const appData = process.env.APPDATA;
  if (appData) return join(appData, "frpcclient");
  return process.dataDir ?? ".";
}

/** 转义 PowerShell 单引号字符串。 */
function ps(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const AUTOSTART_ENTRY = "frpcclient-frpc";

// ---------------------------------------------------------------------------
// 进程查询 / 终止 / 分离启动
// ---------------------------------------------------------------------------

export interface FrpcProcess {
  pid: number;
  cmdline: string;
}

interface CimRow {
  ProcessId?: number;
  CommandLine?: string | null;
}

/** 查询命令行里包含 marker 的 frpc 进程（用于识别独立运行的 frpc）。 */
export async function findFrpcProcesses(marker: string, excludePid: number): Promise<FrpcProcess[]> {
  const script =
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; " +
    "Get-CimInstance Win32_Process -Filter 'Name=''frpc.exe''' | " +
    "Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress";
  let out = "";
  try {
    out = (await run("powershell", ["-NoProfile", "-Command", script], { timeoutMs: 20_000 })).stdout.trim();
  } catch {
    return [];
  }
  if (!out) return [];
  let rows: CimRow[];
  try {
    const parsed = JSON.parse(out) as CimRow | CimRow[];
    rows = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
  const found: FrpcProcess[] = [];
  for (const row of rows) {
    const pid = Number(row.ProcessId);
    if (!pid || pid === excludePid) continue;
    const cmdline = row.CommandLine ?? "";
    if (!marker || cmdline.includes(marker)) found.push({ pid, cmdline });
  }
  return found;
}

/** 强制结束一组进程。 */
export async function terminatePids(pids: number[]): Promise<void> {
  for (const pid of pids) {
    try {
      await run("taskkill", ["/F", "/PID", String(pid)], { timeoutMs: 10_000 });
    } catch {
      // 进程可能已经退出
    }
  }
}

/** 启动一个脱离本应用生命周期的进程（经 WMI 创建，返回其 pid）。 */
export async function createDetached(exe: string, args: string[]): Promise<number> {
  const cmdline = [exe, ...args].map((a) => (/[ "\t]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(" ");
  const script = `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=${ps(cmdline)}}; Write-Output ($r.ReturnValue.ToString() + '|' + $r.ProcessId.ToString())`;
  const { stdout } = await run("powershell", ["-NoProfile", "-Command", script], { timeoutMs: 20_000 });
  const [code, pid] = stdout.trim().split("|");
  if (code !== "0") throw new Error(`系统拒绝创建进程（WMI code=${code}）`);
  return Number(pid) || 0;
}

// ---------------------------------------------------------------------------
// 注册表（frpc 独立自启，HKCU Run）
// ---------------------------------------------------------------------------

export async function frpcAutostartValue(): Promise<string> {
  try {
    const { stdout } = await run("reg", ["query", RUN_KEY, "/v", AUTOSTART_ENTRY], { timeoutMs: 10_000 });
    const line = stdout.split(/\r?\n/).find((l) => l.includes(AUTOSTART_ENTRY) && /REG_SZ/i.test(l));
    return line ? line.split(/REG_SZ/i)[1].trim() : "";
  } catch {
    return "";
  }
}

export async function setFrpcAutostart(exe: string, tomlPath: string): Promise<void> {
  const value = `"${exe}" -c "${tomlPath}"`;
  await run("reg", ["add", RUN_KEY, "/v", AUTOSTART_ENTRY, "/t", "REG_SZ", "/d", value, "/f"], {
    timeoutMs: 10_000,
  });
}

export async function clearFrpcAutostart(): Promise<void> {
  try {
    await run("reg", ["delete", RUN_KEY, "/v", AUTOSTART_ENTRY, "/f"], { timeoutMs: 10_000 });
  } catch (e) {
    // 值不存在视为成功
    if (!String((e as Error).message).includes("unable to find")) throw e;
  }
}

// ---------------------------------------------------------------------------
// frpc.exe 探测
// ---------------------------------------------------------------------------

export async function detectFrpcExe(): Promise<string> {
  // 应用启动目录（程序目录放着 frpc.exe 是最常见布局）
  try {
    const { Application } = await import("nsh/desktop");
    const cwd = Application.launch().cwd;
    if (cwd) {
      const candidate = join(cwd, "frpc.exe");
      if (await exists(candidate)) return candidate;
    }
  } catch {
    // 桌面模块不可用（headless / web）时忽略
  }
  try {
    const { stdout } = await run("where", ["frpc.exe"], { timeoutMs: 10_000 });
    const first = stdout.split(/\r?\n/).find((l) => l.trim());
    if (first) return first.trim();
  } catch {
    // where 未命中
  }
  return "";
}

async function exists(p: string): Promise<boolean> {
  try {
    const { stat } = await import("fs/promises");
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}
