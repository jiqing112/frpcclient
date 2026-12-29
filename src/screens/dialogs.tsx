// 全局对话框：服务器配置、配置命名（新建/重命名/导入）。

import { signal } from "nsh";
import { Text, View } from "nsh";
import {
  deepClone,
  LOG_LEVELS,
  sanitizeName,
  toBool,
  toInt,
  TRANSPORT_PROTOCOLS,
  type ProfileData,
} from "../lib/model";
import { currentProfile, profileData, restart, saveCurrent, status } from "../lib/store";
import {
  Button,
  cn,
  confirmDialog,
  errorDialog,
  Field,
  Input,
  Modal,
  ModalFooter,
  Section,
  Select,
  Switch,
  toast,
} from "../ui";

// ---------------------------------------------------------------------------
// 服务器配置
// ---------------------------------------------------------------------------

const serverOpen = signal(false);
const serverDraft = signal<ProfileData | null>(null);
const serverError = signal("");

export function openServerDialog(): void {
  serverDraft.set(deepClone(profileData()));
  serverError.set("");
  serverOpen.set(true);
}

export function ServerDialog() {
  const close = () => serverOpen.set(false);
  const save = async () => {
    const draft = serverDraft();
    if (!draft) return;
    // frpc 严格解析：客户端级 transport 不存在 useEncryption/useCompression（仅代理级有效）
    const tr = draft.transport as Record<string, unknown> | undefined;
    if (tr) {
      delete tr.useEncryption;
      delete tr.useCompression;
    }
    serverOpen.set(false);
    profileData.set(draft);
    try {
      await saveCurrent();
      toast("已保存");
    } catch (e) {
      void errorDialog("保存失败", String((e as Error).message ?? e));
      return;
    }
    if (status().running) {
      const ok = await confirmDialog({
        title: "已保存",
        message: "frpc 正在运行，立即重启以使新配置生效？",
        okText: "重启",
      });
      if (ok) {
        try {
          await restart(currentProfile());
        } catch (e) {
          void errorDialog("重启失败", String((e as Error).message ?? e));
        }
      }
    }
  };

  const d = () => serverDraft();
  const set = (patch: Partial<ProfileData>) => {
    serverDraft.update((prev) => (prev ? { ...prev, ...patch } : prev));
  };
  const auth = () => (d()?.auth ?? {}) as Record<string, unknown>;
  const tr = () => (d()?.transport ?? {}) as Record<string, unknown>;
  const tls = () => (tr().tls ?? {}) as Record<string, unknown>;
  const log = () => (d()?.log ?? {}) as Record<string, unknown>;
  const ws = () => {
    const raw = d()?.webServer;
    return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  };

  return (
    <Modal
      open={serverOpen()}
      onOpenChange={(open) => (open ? undefined : close())}
      title="服务器配置"
      width={560}
      scroll
      footer={
        <ModalFooter error={serverError()}>
          <Button variant="outline" onPress={close}>
            取消
          </Button>
          <Button onPress={() => void save()}>保存</Button>
        </ModalFooter>
      }
    >
      <If when={d()}>
        <View class="flex-col gap-3">
          <Section title="连接">
            <Field label="地址">
              <Input
      class="flex-1"
                value={String(d()!.serverAddr ?? "")}
                placeholder="127.0.0.1"
                onChange={(v) => set({ serverAddr: v })}
              />
            </Field>
            <Field label="端口">
              <Input
                class="w-24"
                value={String(d()!.serverPort ?? 7000)}
                placeholder="7000"
                onChange={(v) => set({ serverPort: toInt(v, 7000) })}
              />
            </Field>
            <Field label="用户">
              <Input
      class="flex-1" value={String(d()!.user ?? "")} onChange={(v) => set({ user: v })} />
            </Field>
            <FieldRowLoginFail value={toBool(d()!.loginFailExit)} onChange={(v) => set({ loginFailExit: v })} />
          </Section>

          <Section title="认证">
            <Field label="方式">
              <Select
                class="w-40"
                items={[
                  { value: "token", title: "token" },
                  { value: "oidc", title: "oidc" },
                ]}
                value={String(auth().method ?? "token")}
                onChange={(v) => set({ auth: { ...auth(), method: v } })}
              />
            </Field>
            <Field label="Token">
              <Input
      class="flex-1"
                value={String(auth().token ?? "")}
                onChange={(v) => set({ auth: { ...auth(), token: v } })}
              />
            </Field>
            <Field label="用户">
              <Input
      class="flex-1"
                value={String(auth().user ?? "")}
                disabled={String(auth().method ?? "token") !== "oidc"}
                onChange={(v) => set({ auth: { ...auth(), user: v } })}
              />
            </Field>
          </Section>

          <Section title="传输">
            <Field label="协议">
              <Select
                class="w-40"
                items={TRANSPORT_PROTOCOLS.map((p) => ({ value: p, title: p }))}
                value={String(tr().protocol ?? "tcp")}
                onChange={(v) => set({ transport: { ...tr(), protocol: v } })}
              />
            </Field>
            <Field label="心跳间隔">
              <Input
                class="w-24"
                value={String(toInt(tr().heartbeatInterval, 30))}
                onChange={(v) => set({ transport: { ...tr(), heartbeatInterval: toInt(v, 30) } })}
              />
            </Field>
            <Field label="心跳超时">
              <Input
                class="w-24"
                value={String(toInt(tr().heartbeatTimeout, 90))}
                onChange={(v) => set({ transport: { ...tr(), heartbeatTimeout: toInt(v, 90) } })}
              />
            </Field>
            <Field label="连接池">
              <Input
                class="w-24"
                value={String(toInt(tr().poolCount, 0))}
                onChange={(v) => {
                  const pool = toInt(v, 0);
                  const next = { ...tr() };
                  if (pool > 0) next.poolCount = pool;
                  else delete next.poolCount;
                  set({ transport: next });
                }}
              />
            </Field>
            <Field label="TLS">
              <Switch
                checked={tls().enable !== false}
                onChange={(v) => set({ transport: { ...tr(), tls: { ...tls(), enable: v } } })}
              />
            </Field>
          </Section>

          <Section title="日志">
            <Field label="级别">
              <Select
                class="w-40"
                items={LOG_LEVELS.map((p) => ({ value: p, title: p }))}
                value={String(log().level ?? "info")}
                onChange={(v) => set({ log: { ...log(), level: v } })}
              />
            </Field>
            <Field label="保留天数">
              <Input
                class="w-24"
                value={String(toInt(log().maxDays, 3))}
                onChange={(v) => set({ log: { ...log(), maxDays: toInt(v, 3) } })}
              />
            </Field>
          </Section>

          <Section title="本地管理">
            <Field label="webServer">
              <Switch
                checked={ws() !== null}
                onChange={(v) => set({ webServer: v ? { addr: "127.0.0.1", port: 7400 } : undefined })}
              />
            </Field>
            <If when={ws()}>
              {(w) => (
                <>
                  <Field label="地址">
                    <Input
      class="flex-1"
                      value={String(w().addr ?? "127.0.0.1")}
                      onChange={(v) => set({ webServer: { ...w(), addr: v } })}
                    />
                  </Field>
                  <Field label="端口">
                    <Input
                      class="w-24"
                      value={String(toInt(w().port, 7400))}
                      onChange={(v) => set({ webServer: { ...w(), port: toInt(v, 7400) } })}
                    />
                  </Field>
                  <Field label="账号">
                    <Input
      class="flex-1"
                      value={String(w().user ?? "")}
                      onChange={(v) => set({ webServer: { ...w(), user: v } })}
                    />
                  </Field>
                  <Field label="密码">
                    <Input
      class="flex-1"
                      value={String(w().password ?? "")}
                      onChange={(v) => set({ webServer: { ...w(), password: v } })}
                    />
                  </Field>
                </>
              )}
            </If>
          </Section>
        </View>
      </If>
    </Modal>
  );
}

function FieldRowLoginFail(props: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Field label="登录失败退出">
      <Switch checked={props.value} onChange={props.onChange} />
    </Field>
  );
}

// ---------------------------------------------------------------------------
// 配置命名（新建 / 重命名 / 导入）
// ---------------------------------------------------------------------------

interface NameRequest {
  title: string;
  confirmText: string;
  initial?: string;
  existing?: string[];
  allowCopy?: boolean;
  copySource?: string;
  onConfirm: (name: string, copyFrom: string | null) => void | Promise<void>;
}

const nameRequest = signal<NameRequest | null>(null);
const nameValue = signal("");
const nameMode = signal("blank");
const nameError = signal("");

export function profileNameDialog(opts: Omit<NameRequest, never>): void {
  nameValue.set(opts.initial ?? "");
  nameMode.set("blank");
  nameError.set("");
  nameRequest.set(opts);
}

export function ProfileNameDialog() {
  const close = () => nameRequest.set(null);
  const confirm = async () => {
    const req = nameRequest();
    if (!req) return;
    const raw = nameValue().trim();
    if (!raw) {
      nameError.set("请输入配置名称");
      return;
    }
    const name = sanitizeName(raw);
    if ((req.existing ?? []).includes(name)) {
      nameError.set(`名称「${name}」已存在`);
      return;
    }
    close();
    await req.onConfirm(name, req.allowCopy && nameMode() === "copy" ? (req.copySource ?? null) : null);
  };

  const pathHint = () => {
    const raw = nameValue().trim();
    return raw ? `profiles/${sanitizeName(raw)}.toml` : "";
  };

  return (
    <Modal
      open={nameRequest() !== null}
      onOpenChange={(open) => (open ? undefined : close())}
      title={nameRequest()?.title ?? ""}
      width={420}
      footer={
        <ModalFooter error={nameError()}>
          <Button variant="outline" onPress={close}>
            取消
          </Button>
          <Button onPress={() => void confirm()}>{nameRequest()?.confirmText ?? "确定"}</Button>
        </ModalFooter>
      }
    >
      <View class="flex-col gap-3">
        <Input
      class="flex-1"
          value={nameValue()}
          onChange={nameValue.set}
          placeholder="配置名称"
          onSubmit={() => void confirm()}
        />
        <If when={nameRequest()?.allowCopy}>
          <View class={cn("flex-col gap-2 rounded-lg border border-border p-3")}>
            <Text class="text-xs font-medium text-muted-foreground">创建方式</Text>
            <Select
              items={[
                { value: "blank", title: "空白配置" },
                { value: "copy", title: `复制「${nameRequest()?.copySource ?? ""}」` },
              ]}
              value={nameMode()}
              onChange={nameMode.set}
            />
          </View>
        </If>
        <If when={pathHint()}>
          <Text class="text-xs text-muted-foreground">{pathHint()}</Text>
        </If>
      </View>
    </Modal>
  );
}
