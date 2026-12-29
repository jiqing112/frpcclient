// 应用外壳：顶栏（状态 + 动作）、侧栏（配置列表）与标签页内容。
// 注意：组件体只运行一次，所有随状态变化的读取都在 JSX 绑定或闭包里。

import { signal } from "nsh";
import { Menu } from "nsh/desktop";
import { Text, View } from "nsh";
import {
  createProfile,
  currentProfile,
  deleteProfile,
  exportTomlFile,
  importTomlFile,
  profiles,
  renameProfile as renameProfileAction,
  restart,
  saveCurrent,
  saveNote,
  start,
  status,
  stop,
  switchProfile,
  type ProfileSummary,
} from "../lib/store";
import { Badge, Button, confirmDialog, errorDialog, Icon, Tabs } from "../ui";
import { profileNameDialog } from "./dialogs";
import { LogsScreen } from "./logs";
import { ProxiesScreen } from "./proxies";
import { SettingsScreen } from "./settings";

const TAB_ITEMS = [
  { id: "proxies", label: "代理" },
  { id: "logs", label: "日志" },
  { id: "settings", label: "设置" },
];

export function Shell() {
  return (
    <View class="flex-1 flex-col bg-background">
      <Header />
      <View class="flex-1 flex-row">
        <Sidebar />
        <MainTabs />
      </View>
    </View>
  );
}

function MainTabs() {
  const tab = signal("proxies");
  return (
    <View class="flex-1 flex-col">
      <View class="flex-row items-center justify-between px-6 pt-4 pb-3">
        <Tabs items={TAB_ITEMS} value={tab()} onChange={tab.set} />
        <Text class="text-xs text-muted-foreground">{saveNote()}</Text>
      </View>
      <View class="flex-1 flex-col">
        <If when={tab() === "proxies"}>
          <ProxiesScreen />
        </If>
        <If when={tab() === "logs"}>
          <LogsScreen />
        </If>
        <If when={tab() === "settings"}>
          <SettingsScreen />
        </If>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 顶栏
// ---------------------------------------------------------------------------

function Header() {
  const stopped = () => !status().running && !status().external;
  return (
    <View class="h-12 flex-row items-center gap-3 border-b border-border px-4">
      <View class="size-6 items-center justify-center rounded-md bg-primary">
        <Icon name="server" size={14} color="token:primary-foreground" />
      </View>
      <Text class="text-sm font-semibold text-foreground">frpc 控制台</Text>
      <If when={status().running}>
        <Badge tone="success">运行中</Badge>
      </If>
      <If when={status().external}>
        <Badge tone="success">独立运行</Badge>
      </If>
      <If when={stopped()}>
        <Badge>已停止</Badge>
      </If>
      <If when={status().running}>
        {() => <Text class="text-xs text-muted-foreground">{`PID ${status().pid}`}</Text>}
      </If>
      <View class="flex-1" />
      <View class="flex-row items-center gap-2">
        <Button size="sm" onPress={() => void actStart()} disabled={!stopped()}>
          <Icon name="play" size={12} filled color="token:primary-foreground" />
          启动
        </Button>
        <Button size="sm" variant="outline" onPress={() => void actStop()} disabled={stopped()}>
          <Icon name="stop" size={12} filled />
          停止
        </Button>
        <Button size="sm" variant="outline" onPress={() => void actRestart()} disabled={stopped()}>
          <Icon name="rotate" size={12} />
          重启
        </Button>
      </View>
    </View>
  );
}

async function actStart(): Promise<void> {
  try {
    await saveCurrent();
    await start(currentProfile());
  } catch (e) {
    void errorDialog("无法启动", String((e as Error).message ?? e));
  }
}

async function actStop(): Promise<void> {
  try {
    await stop();
  } catch (e) {
    void errorDialog("停止失败", String((e as Error).message ?? e));
  }
}

async function actRestart(): Promise<void> {
  try {
    await saveCurrent();
    await restart(currentProfile());
  } catch (e) {
    void errorDialog("重启失败", String((e as Error).message ?? e));
  }
}

// ---------------------------------------------------------------------------
// 侧栏
// ---------------------------------------------------------------------------

function Sidebar() {
  return (
    <View class="w-56 shrink-0 flex-col border-r border-border bg-sidebar p-2">
      <View class="flex-row items-center justify-between px-2 py-1.5">
        <Text class="text-xs font-medium text-muted-foreground">配置</Text>
        <View class="flex-row items-center gap-1">
          <Button size="icon-sm" variant="ghost" onPress={() => void newProfile()} accessibilityLabel="新建配置">
            <Icon name="plus" size={15} />
          </Button>
          <Button size="icon-sm" variant="ghost" onPress={() => void importToml()} accessibilityLabel="导入 toml">
            <Icon name="upload" size={14} />
          </Button>
        </View>
      </View>
      <View class="flex-1 flex-col gap-0.5">
        <Each of={profiles()} key={(p) => p.name}>
          {(p) => <ProfileItem name={p().name} />}
        </Each>
      </View>
    </View>
  );
}

function ProfileItem(props: { name: string }) {
  const active = () => props.name === currentProfile();
  const summary = () => profiles().find((p) => p.name === props.name);
  return (
    <View
      role="button"
      class={cnRow(active())}
      onPress={() => void switchProfile(props.name)}
    >
      <View class="min-w-0 flex-1 flex-col gap-0.5 px-2 py-1.5">
        <Text class="text-sm font-medium line-clamp-1 text-foreground">
          {props.name}
        </Text>
        <Text class="text-xs text-muted-foreground line-clamp-1">
          {addrText(summary())}
        </Text>
      </View>
      <Button
        size="icon-sm"
        variant="ghost"
        onPress={() => void Menu.popup(profileMenu(props.name))}
        accessibilityLabel="配置操作"
      >
        <Icon name="more" size={14} />
      </Button>
    </View>
  );
}

function addrText(p: ProfileSummary | undefined): string {
  if (!p) return "—";
  return p.addr ? `${p.addr}:${p.port}` : "—";
}

function cnRow(active: boolean): string {
  return [
    "flex-row items-center rounded-md pr-1",
    active ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60",
  ].join(" ");
}

function profileMenu(name: string) {
  return [
    {
      label: "重命名",
      onSelect: () => void doRename(name),
    },
    {
      label: "导出 toml",
      onSelect: () => void doExport(name),
    },
    { type: "separator" as const },
    {
      label: "删除",
      destructive: true,
      disabled: name === "default",
      onSelect: () => void doDelete(name),
    },
  ];
}

async function newProfile(): Promise<void> {
  profileNameDialog({
    title: "新建配置",
    confirmText: "创建",
    allowCopy: true,
    copySource: currentProfile(),
    existing: profiles().map((p) => p.name),
    onConfirm: async (name, copyFrom) => {
      try {
        await createProfile(name, copyFrom ?? "");
      } catch (e) {
        void errorDialog("创建失败", String((e as Error).message ?? e));
      }
    },
  });
}

async function doRename(oldName: string): Promise<void> {
  profileNameDialog({
    title: "重命名配置",
    confirmText: "重命名",
    initial: oldName,
    existing: profiles().map((p) => p.name).filter((n) => n !== oldName),
    onConfirm: async (name) => {
      try {
        await renameProfileAction(oldName, name);
      } catch (e) {
        void errorDialog("重命名失败", String((e as Error).message ?? e));
      }
    },
  });
}

async function doDelete(name: string): Promise<void> {
  const ok = await confirmDialog({
    title: "删除配置",
    message: `确定删除「${name}」吗？`,
    okText: "删除",
    danger: true,
  });
  if (!ok) return;
  try {
    await deleteProfile(name);
    if (currentProfile() === name) await switchProfile("default");
  } catch (e) {
    void errorDialog("删除失败", String((e as Error).message ?? e));
  }
}

async function importToml(): Promise<void> {
  const { FileDialog } = await import("nsh/desktop");
  try {
    const srcPath = await FileDialog.openFile({
      title: "选择要导入的 frpc.toml",
      filters: [{ name: "TOML", extensions: ["toml"] }],
    });
    if (!srcPath) return;
    const base = srcPath.split(/[\\/]/).pop() ?? "imported";
    profileNameDialog({
      title: "导入配置",
      confirmText: "导入",
      initial: base.replace(/\.toml$/i, ""),
      existing: profiles().map((p) => p.name),
      onConfirm: async (name) => {
        try {
          await importTomlFile(srcPath, name);
        } catch (e) {
          void errorDialog("导入失败", String((e as Error).message ?? e));
        }
      },
    });
  } catch (e) {
    void errorDialog("导入失败", String((e as Error).message ?? e));
  }
}

async function doExport(name: string): Promise<void> {
  const { FileDialog } = await import("nsh/desktop");
  try {
    const path = await FileDialog.saveFile({
      title: "导出到 toml 文件",
      fileName: `${name}.toml`,
      filters: [{ name: "TOML", extensions: ["toml"] }],
    });
    if (!path) return;
    await exportTomlFile(name, path);
  } catch (e) {
    void errorDialog("导出失败", String((e as Error).message ?? e));
  }
}
