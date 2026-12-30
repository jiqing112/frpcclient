// 操作系统层：便携数据目录（exe 同目录）、PowerShell/WMI 进程操作、
// 注册表自启、frpc.exe 探测。仅面向 Windows 10/11 设计（与旧版一致）。

import fs from "fs/promises";
import { join } from "path";
import { run } from "process";

/**
 * fs 数据操作的数据目录：相对根 "."。
 * nsh 把相对 fs 根锚定到应用目录（打包后即 exe 所在目录），配置/日志跟随 exe，
 * 实现绿色便携。目录不可写（如装进 Program Files）时由 dataDir() 回退到系统数据目录。
 */
const FS_ROOT = ".";

/** exe 所在目录的绝对路径（缓存）。WMI 查询 powershell 的父进程得到，任意 cwd 下都可靠。 */
export async function appDir(): Promise<string> {
  if (cachedAppDir !== null) return cachedAppDir;
  try {
    const { stdout } = await run(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "$p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $PID); $pp = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $p.ParentProcessId); Split-Path -Path $pp.ExecutablePath -Parent",
      ],
      { timeoutMs: 20_000 },
    );
    const dir = stdout.trim();
    if (dir) {
      cachedAppDir = dir;
      return dir;
    }
  } catch {
    // powershell 不可用时走回退
  }
  cachedAppDir = process.dataDir ?? "";
  return cachedAppDir;
}

let cachedAppDir: string | null = null;
let portable: boolean | null = null;

/**
 * 数据目录（fs 操作用）：exe 目录可写时返回相对根 "."（便携模式），
 * 否则回退到系统的应用数据目录（%APPDATA%\com.frpcclient.console）。
 */
export async function dataDir(): Promise<string> {
  if (portable === null) {
    try {
      const probe = join(FS_ROOT, ".write-test");
      await fs.writeFile(probe, "1");
      await fs.unlink(probe);
      portable = true;
    } catch {
      portable = false;
    }
  }
  return portable ? FS_ROOT : (process.dataDir ?? FS_ROOT);
}

/** 数据目录的绝对路径（展示、打开目录、frpc 命令行等需要绝对路径的场合）。 */
export async function dataDirAbsolute(): Promise<string> {
  return (await dataDir()) === FS_ROOT ? appDir() : (process.dataDir ?? FS_ROOT);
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
  // exe 同目录（便携布局：frpc.exe 与本程序放在一起）
  try {
    const candidate = join(FS_ROOT, "frpc.exe");
    if (await isFile(candidate)) {
      return join(await appDir(), "frpc.exe");
    }
  } catch {
    // 相对根不可用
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

async function isFile(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isFile();
  } catch {
    return false;
  }
}
