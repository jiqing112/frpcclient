// 设置页：frpc 路径 + 行为选项 + frpc 独立自启。

import { Text, View } from "nsh";
import { FileDialog, openPath } from "nsh/desktop";
import {
  dataDirDisplay,
  saveSettingsAction,
  settings,
  startDetached,
  type SaveSettingsResult,
} from "../lib/store";
import { Button, confirmDialog, errorDialog, Field, Icon, Input, Section, Switch, toast } from "../ui";

export function SettingsScreen() {
  const s = () => settings();

  const patch = (p: Partial<ReturnType<typeof s>>) => {
    settings.update((prev) => ({ ...prev, ...p }));
  };

  const persist = (p: Partial<ReturnType<typeof s>>) => {
    const next = { ...settings(), ...p };
    settings.set(next);
    void saveSettingsAction(next).then(report);
  };

  const report = (res: SaveSettingsResult) => {
    if (res.autostartError) toast(`自启设置失败：${res.autostartError}`, "error");
    if (res.frpcAutostartError) {
      toast(`frpc 自启失败：${res.frpcAutostartError}`, "error");
      return;
    }
    if (res.suggestStartDetached) {
      toast("已注册系统自启");
      void confirmDialog({
        title: "frpc 独立自启",
        message: "登录后 frpc 将自动运行。现在就以独立进程启动？",
        okText: "启动",
      }).then((ok) => {
        if (!ok) return;
        startDetached(settings().currentProfile).catch((e: Error) => void errorDialog("启动失败", e.message));
      });
    }
  };

  const browse = async () => {
    const path = await FileDialog.openFile({
      title: "选择 frpc.exe",
      filters: [{ name: "frpc.exe", extensions: ["exe"] }],
    });
    if (path) persist({ frpcExe: path });
  };

  const registered = () => s().frpcAutostart && s().frpcAutostartProfile;

  return (
    <View class="flex-1 flex-col gap-4 px-6 pb-6">
      <If when={!s().frpcExe}>
        <View class="flex-row items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <Text class="text-sm text-amber-700 dark:text-amber-400">未找到 frpc.exe，请指定路径</Text>
        </View>
      </If>

      <Section title="frpc">
        <Field label="路径">
          <Input
            class="flex-1"
            value={s().frpcExe}
            placeholder="frpc.exe 路径，留空自动探测"
            onChange={(v) => patch({ frpcExe: v })}
            onSubmit={() => persist({ frpcExe: settings().frpcExe })}
          />
          <Button size="sm" variant="outline" onPress={() => void browse()}>
            浏览
          </Button>
        </Field>
        <Field label="独立自启">
          <Switch checked={s().frpcAutostart} onChange={(v) => persist({ frpcAutostart: v })} />
        </Field>
        <If when={registered()}>
          {() => (
            <Text class="text-xs text-muted-foreground">{`登录后自动运行配置「${s().frpcAutostartProfile}」`}</Text>
          )}
        </If>
        <Field label="立即运行">
          <Button
            size="sm"
            variant="outline"
            onPress={() => {
              void startDetached(s().currentProfile).catch((e: Error) =>
                void errorDialog("启动失败", e.message),
              );
            }}
          >
            以独立进程启动
          </Button>
        </Field>
      </Section>

      <Section title="行为">
        <Field label="最小化到托盘">
          <Switch checked={s().minimizeToTray} onChange={(v) => persist({ minimizeToTray: v })} />
        </Field>
        <Field label="开机自启">
          <Switch checked={s().autostart} onChange={(v) => persist({ autostart: v })} />
        </Field>
        <Field label="自启时连接">
          <Switch checked={s().autoReconnect} onChange={(v) => persist({ autoReconnect: v })} />
        </Field>
        <Field label="退出时停止">
          <Switch checked={s().stopOnExit} onChange={(v) => persist({ stopOnExit: v })} />
        </Field>
      </Section>

      <View class="flex-row items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onPress={() => {
            void openPath(dataDirDisplay()).catch((e: Error) => void errorDialog("打开失败", e.message));
          }}
        >
          <Icon name="folder" size={13} />
          配置目录
        </Button>
        <Text class="text-xs text-muted-foreground line-clamp-1">
          {dataDirDisplay()}
        </Text>
      </View>
    </View>
  );
}
