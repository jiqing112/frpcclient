// 日志页：frpc 实时输出 + 自动滚动 / 清空 / 打开日志目录。

import { effect, signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { ScrollRef } from "nsh";
import { openPath } from "nsh/desktop";
import { clearLogs, logs } from "../lib/store";
import { Button, Checkbox, errorDialog, Icon } from "../ui";

import { logsDirectory } from "../lib/backend";

const follow = signal(true);
const logsDir = signal("");
void logsDirectory().then(logsDir.set);

export function LogsScreen() {
  let scroller: ScrollRef | undefined;

  // 新日志到达时跟随滚动
  effect(() => {
    const count = logs().length;
    if (follow() && count > 0) {
      scroller?.scrollTo({ y: Number.MAX_SAFE_INTEGER });
    }
  });

  return (
    <View class="flex-1 flex-col gap-3 px-6 pb-6">
      <View class="flex-row items-center gap-3">
        <Checkbox
          checked={follow()}
          onChange={(v) => follow.set(v)}
          label="自动滚动"
        />
        <View class="flex-1" />
        <Button size="sm" variant="ghost" onPress={() => clearLogs()}>
          清空
        </Button>
        <Button
          size="sm"
          variant="outline"
          onPress={() => {
            void openPath(logsDir()).catch((e: Error) => void errorDialog("打开失败", e.message));
          }}
        >
          <Icon name="folder" size={13} />
          日志目录
        </Button>
      </View>
      <View class="flex-1 flex-col overflow-hidden rounded-lg border border-border bg-muted/40">
        <Scroll
          ref={(node) => (scroller = node)}
          class="flex-1 flex-col px-4 py-3"
        >
          <Each of={logs()}>
            {(line) => (
              <Text
                class={
                  line().system
                    ? "font-mono text-xs leading-5 text-muted-foreground"
                    : "font-mono text-xs leading-5 text-foreground"
                }
              >
                {line().text || " "}
              </Text>
            )}
          </Each>
          <If when={logs().length === 0}>
            <Text class="text-sm text-muted-foreground">暂无日志</Text>
          </If>
        </Scroll>
      </View>
    </View>
  );
}
