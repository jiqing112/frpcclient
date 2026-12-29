// 应用入口：窗口、托盘、单实例与生命周期。

import { cleanup, effect } from "nsh";
import { mount, View } from "nsh";
import { Application, Tray, Window, currentWindow, isAvailable } from "nsh/desktop";
import type { WindowRef } from "nsh/desktop";
import { boot, currentProfile, settings, start, startScanLoop, status, stop, systemLog } from "./src/lib/store";
import { terminatePids } from "./src/lib/platform";
import { Shell } from "./src/screens/shell";
import { ProfileNameDialog, ServerDialog } from "./src/screens/dialogs";
import { ProxyDialog } from "./src/screens/proxies";
import { ConfirmHost, ToastHost } from "./src/ui";
import trayOn from "./assets/tray-on.svg";
import trayOff from "./assets/tray-off.svg";

function App() {
  // 启动：加载设置与配置，随后周期扫描独立运行的 frpc
  void boot()
    .then(() => startScanLoop())
    .catch((e: Error) => systemLog(`[系统] 启动失败：${e.message}`));

  // 窗口、托盘与生命周期仅桌面可用
  if (isAvailable) {
    const win = currentWindow();

    // 关闭窗口时缩到托盘（托盘停用时直接关闭）
    win.on("closePress", () => {
      if (settings().minimizeToTray) win.hide();
      else win.close();
    });

    // 托盘：图标颜色随运行状态变化
    effect(() => {
      if (!settings().minimizeToTray) {
        Tray.set(null);
        return;
      }
      const running = status().running;
      Tray.set({
        icon: running ? trayOn : trayOff,
        tooltip: running ? "frpc 客户端（运行中）" : "frpc 客户端",
        onClick: () => showWindow(win),
        menu: [
          { label: "显示主窗口", onSelect: () => showWindow(win) },
          { label: running ? "停止 frpc" : "启动 frpc", onSelect: () => void toggleFrpc() },
          { type: "separator" },
          { label: "退出", onSelect: () => Application.quit() },
        ],
      });
    });
    cleanup(() => Tray.set(null));

    // 退出前按设置停止本应用管理的 frpc
    Application.on("quit", async () => {
      const st = status();
      if (st.running && settings().stopOnExit) {
        await terminatePids([st.pid]);
      }
    });

    // 单实例：再次启动唤起已有窗口
    Application.on("secondInstance", () => showWindow(win));
    Application.on("reopen", () => showWindow(win));
  }

  return (
    <View class="flex-1 flex-col bg-background">
      <Shell />
      <ServerDialog />
      <ProxyDialog />
      <ProfileNameDialog />
      <ConfirmHost />
      <ToastHost />
    </View>
  );
}

function showWindow(win: WindowRef): void {
  win.show();
  win.focus();
}

async function toggleFrpc(): Promise<void> {
  if (status().running) {
    await stop();
  } else {
    await start(currentProfile(), { silent: true }).catch(() => {});
  }
}

mount(() => <Window id="main" title="frpc 控制台">{App}</Window>);
