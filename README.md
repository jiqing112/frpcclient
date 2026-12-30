# frpc 控制台（nsh 版）


<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
    <img src="docs/screenshot-light.png" alt="frpc 控制台" width="880">
  </picture>
</p>

用 [Native Shell (nsh)](https://nsh.dev) 重写的 frp 客户端图形管理工具：
单一 TSX 代码库，Windows 上以 Win32/Direct2D 原生渲染，无 WebView、无 Node、无 Rust 工具链依赖。

**绿色便携**：配置文件（`settings.json`、`profiles\*.toml`、`logs\`）默认存放在
**exe 同目录**，整个目录拷走即完成迁移；目录不可写（如装进 Program Files）时自动
回退到系统的应用数据目录（`%APPDATA%\com.frpcclient.console`）。

## 功能

- 多 Profile（多 frps 服务器）管理：新建/复制/重命名/删除/导入/导出 toml
- 代理（`[[proxies]]`）管理：tcp/udp/http/https/stcp/sudp/xtcp，
  按类型显隐配置分区，启动前集中校验（名称唯一、端口范围、远程端口重复）
- 服务器配置：连接/认证/传输/日志/webServer 表单化编辑；
  未知字段（plugin、healthCheck、tcpMux 等）在编辑往返中原样保留
- 修改即保存，顶栏显示最近保存时间；frpc 运行中保存询问是否重启生效
- 实时日志：frpc 日志文件增量 tail，自动滚动/清空/打开日志目录
- 系统托盘：两态图标，左键唤起窗口，右键启停/退出；关闭窗口缩到托盘
- frpc 独立自启：写入注册表 `HKCU\...\Run`（`frpcclient-frpc`），
  启动文件随配置修改自动同步；周期扫描独立运行的 frpc 并可接管/停止
- 本 GUI 开机自启、自启时自动连接当前 profile、退出时自动停止 frpc
- 单实例：重复启动唤起已有窗口（nsh.json `singleInstance`）

## 架构

```
frpcclient-nsh/
├── App.tsx              入口：窗口/托盘/单实例/退出清理
├── nsh.json             应用元数据、窗口尺寸、singleInstance、theme
├── theme.json           shadcn/zinc 设计令牌（light + dark）
├── assets/              托盘两态图标（SVG）
└── src/
    ├── lib/
    │   ├── toml.ts      TOML 解析/序列化（1.0 核心子集，datetime 原文保留）
    │   ├── model.ts     profile 数据模型、模板、清洗、启动前校验
    │   ├── backend.ts   settings.json / profiles/*.toml 持久化
    │   ├── platform.ts  PowerShell/WMI 进程操作、注册表、frpc.exe 探测
    │   └── store.ts     信号状态与全部动作（对应旧版 service.go）
    ├── ui/index.tsx     组件层：Button/Input/Switch/Checkbox/Select/Badge/
    │                    Modal/Confirm/Toast/Tabs/Icon（shadcn 语义 + 令牌）
    └── screens/         shell（顶栏/侧栏/标签页）、proxies、logs、settings、dialogs
```

要点：

- **无独立后端**。旧版 Go 服务层的职责由两部分承担：
  纯 TS 的 TOML/存储模块 + nsh 内建能力（`fs/promises`、`process`、`Tray`、
  `FileDialog`、`Application.setLaunchAtLogin`）。
- **frpc 以分离进程启动**（PowerShell `Invoke-CimMethod Win32_Process.Create`），
  不随本应用退出而结束；日志来自 frpc 自身日志文件（启动时强制 `log.to`
  指向 `logs\<profile>.log`）的增量 tail，实时性与进程托管解耦。
- `stopOnExit` 关闭时，frpc 在应用退出后继续运行，重启应用可自动识别并接管。
- Windows 注册表自启通过 `reg.exe` 读写，无需额外权限。

## 开发与运行

```powershell
# 安装 nsh（PowerShell）
irm https://nsh.dev/install.ps1 | iex

cd frpcclient-nsh
nsh run            # Windows 原生窗口，热更新
nsh run --target web   # 浏览器预览（无文件系统权限时自动装载演示数据）
nsh check          # 类型检查
nsh test           # TOML 往返测试（7 例）
nsh build          # 产物在 .nsh\out
nsh package        # 打包 Windows 安装包/独立 exe
```

frpc.exe 放在程序同目录或 PATH 中会被自动探测，也可在「设置」页指定。

## 与旧版的差异

| 项 | Go/mygo 版 | nsh 版 |
|---|---|---|
| 运行时 | Go + WebView2 | 原生 Win32/Direct2D（QuickJS 内核） |
| TOML | BurntSushi/toml | 内置 TS 解析器（往返保留未知字段） |
| frpc 进程 | stdout 管道托管 | 分离进程 + 日志文件 tail |
| 退出后 frpc | 随 GUI 退出结束（stopOnExit=true） | 默认存活，可接管 |
| 数据目录 | `%APPDATA%\frpcclient` | 相同，直接沿用 |
