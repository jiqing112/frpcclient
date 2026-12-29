// 代理页：服务器信息条 + 代理表格（增删改复制）+ 代理编辑对话框。

import { signal } from "nsh";
import { Text, View } from "nsh";
import { Menu } from "nsh/desktop";
import {
  deepClone,
  entryValue,
  formatExpose,
  newProxyTemplate,
  SECRET_TYPES,
  splitList,
  toBool,
  toInt,
  WEB_TYPES,
  GROUP_TYPES,
  type ProxyEntry,
} from "../lib/model";
import { profileData, saveCurrent } from "../lib/store";
import {
  Button,
  confirmDialog,
  errorDialog,
  Field,
  Icon,
  Input,
  Modal,
  ModalFooter,
  Section,
  Select,
  Switch,
} from "../ui";
import { openServerDialog } from "./dialogs";

const selected = signal(-1);

// ---------------------------------------------------------------------------
// 服务器信息条
// ---------------------------------------------------------------------------

function ServerStrip() {
  const d = () => profileData();
  const auth = () => (d().auth ?? {}) as Record<string, unknown>;
  const tr = () => (d().transport ?? {}) as Record<string, unknown>;
  const tlsOn = () => ((tr().tls ?? {}) as Record<string, unknown>).enable === true;
  const tokenMissing = () =>
    String(auth().method ?? "token") === "token" && !String(auth().token ?? "").trim();
  return (
    <View class="flex-row items-center gap-3 rounded-lg border border-border bg-card px-4 py-3">
      <Text class="text-sm font-semibold line-clamp-1 text-foreground">
        {`${d().serverAddr ?? "127.0.0.1"}:${d().serverPort ?? 7000}`}
      </Text>
      <View class="h-4 w-px bg-border" />
      <Text
        class={
          tokenMissing()
            ? "text-xs text-amber-600 dark:text-amber-400 line-clamp-1"
            : "text-xs text-muted-foreground line-clamp-1"
        }
      >
        {tokenMissing() ? "token 未设置" : `${String(auth().method ?? "token")} 认证`}
      </Text>
      <Text class="text-xs text-muted-foreground line-clamp-1">
        {`${String(tr().protocol ?? "tcp")}${tlsOn() ? " · TLS" : ""}`}
      </Text>
      <View class="flex-1" />
      <Button size="sm" variant="outline" onPress={openServerDialog}>
        服务器配置
      </Button>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 代理表格
// ---------------------------------------------------------------------------

const PROXY_TYPE_STYLES: Record<string, { bg: string; text: string }> = {
  tcp: { bg: "bg-sky-500/10", text: "text-sky-600 dark:text-sky-400" },
  udp: { bg: "bg-violet-500/10", text: "text-violet-600 dark:text-violet-400" },
  http: { bg: "bg-emerald-500/10", text: "text-emerald-600 dark:text-emerald-400" },
  https: { bg: "bg-teal-500/10", text: "text-teal-600 dark:text-teal-400" },
  stcp: { bg: "bg-amber-500/10", text: "text-amber-600 dark:text-amber-400" },
  sudp: { bg: "bg-orange-500/10", text: "text-orange-600 dark:text-orange-400" },
  xtcp: { bg: "bg-rose-500/10", text: "text-rose-600 dark:text-rose-400" },
};

export function ProxiesScreen() {
  const proxies = () => (profileData().proxies ?? []) as ProxyEntry[];
  const hasSel = () => selected() >= 0 && selected() < proxies().length;

  return (
    <View class="flex-1 flex-col gap-4 px-6 pb-6">
      <ServerStrip />
      <View class="flex-row items-center gap-2">
        <Button size="sm" onPress={() => void addProxy()}>
          <Icon name="plus" size={13} color="#fafafa" />
          新增代理
        </Button>
      </View>
      <View class="flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card">
        <View class="flex-row items-center border-b border-border px-4 py-2">
          <Text class="w-20 text-xs font-medium text-muted-foreground">类型</Text>
          <Text class="w-44 text-xs font-medium text-muted-foreground">名称</Text>
          <Text class="w-44 text-xs font-medium text-muted-foreground">本地</Text>
          <Text class="flex-1 text-xs font-medium text-muted-foreground">对外</Text>
        </View>
        <View class="flex-1 flex-col">
          <Each of={proxies()}>
            {(p, i) => <ProxyRow p={p()} index={i()} selected={i() === selected()} />}
          </Each>
          <If when={proxies().length === 0}>
            <View class="flex-1 items-center justify-center py-16">
              <Text class="text-sm text-muted-foreground">暂无代理规则</Text>
            </View>
          </If>
        </View>
      </View>
      <If when={hasSel()}>
        <View class="flex-row items-center gap-2">
          <Button size="sm" variant="outline" onPress={() => void editProxy(selected())}>
            编辑
          </Button>
          <Button size="sm" variant="outline" onPress={() => void dupProxy(selected())}>
            复制
          </Button>
          <Button size="sm" variant="outline" onPress={() => void delProxy(selected())}>
            删除
          </Button>
        </View>
      </If>
    </View>
  );
}

function ProxyRow(props: { p: ProxyEntry; index: number; selected: boolean }) {
  const typeStyle = PROXY_TYPE_STYLES[props.p.type ?? "tcp"] ?? PROXY_TYPE_STYLES.tcp;
  return (
    <View
      role="button"
      class={
        props.selected
          ? "flex-row items-center bg-accent"
          : "flex-row items-center hover:bg-accent/60"
      }
      onPress={(e) => {
        selected.set(props.index);
        if (e.clickCount === 2) void editProxy(props.index);
      }}
      onContextMenu={() => {
        selected.set(props.index);
        void Menu.popup(proxyMenu(props.index));
      }}
    >
      <View class="w-20 flex-row px-4 py-2.5">
        <View class={`flex-row items-center rounded-md px-1.5 py-0.5 ${typeStyle.bg}`}>
          <Text class={`text-xs font-medium ${typeStyle.text}`}>{props.p.type ?? "tcp"}</Text>
        </View>
      </View>
      <Text class="w-44 pr-2 text-sm line-clamp-1 text-foreground">
        {props.p.name ?? ""}
      </Text>
      <Text class="w-44 pr-2 text-sm text-muted-foreground line-clamp-1">
        {`${props.p.localIP ?? "127.0.0.1"}:${props.p.localPort ?? ""}`}
      </Text>
      <Text class="flex-1 pr-2 text-sm text-muted-foreground line-clamp-1">
        {formatExpose(props.p)}
      </Text>
    </View>
  );
}

function proxyMenu(index: number) {
  return [
    { label: "编辑", onSelect: () => void editProxy(index) },
    { label: "复制", onSelect: () => void dupProxy(index) },
    { type: "separator" as const },
    { label: "删除", destructive: true, onSelect: () => void delProxy(index) },
  ];
}

// ---------------------------------------------------------------------------
// 增删改复制
// ---------------------------------------------------------------------------

const proxiesList = (): ProxyEntry[] => (profileData().proxies ??= []);

function uniqueName(base: string): string {
  const names = new Set(proxiesList().map((p) => p.name));
  let name = base;
  let n = 1;
  while (names.has(name)) {
    n += 1;
    name = `${base}_${n}`;
  }
  return name;
}

async function applyEdit(edit: (list: ProxyEntry[]) => void): Promise<void> {
  const list = proxiesList();
  edit(list);
  profileData.update((d) => ({ ...d, proxies: [...list] }));
  try {
    await saveCurrent();
  } catch (e) {
    void errorDialog("保存失败", String((e as Error).message ?? e));
  }
}

async function addProxy(): Promise<void> {
  const p = newProxyTemplate("tcp");
  p.name = uniqueName(`proxy_${proxiesList().length + 1}`);
  openProxyDialog(p, "新增代理", {
    apply: () =>
      void applyEdit((list) => {
        list.push(p);
        selected.set(list.length - 1);
      }),
  });
}

async function editProxy(index: number): Promise<void> {
  const src = proxiesList()[index];
  if (!src) return;
  openProxyDialog(src, "编辑代理", { original: src });
}

async function dupProxy(index: number): Promise<void> {
  const src = proxiesList()[index];
  if (!src) return;
  const p = deepClone(src);
  p.name = uniqueName(`${p.name ?? "proxy"}_copy`);
  openProxyDialog(p, "复制代理", {
    apply: () =>
      void applyEdit((list) => {
        list.push(p);
        selected.set(list.length - 1);
      }),
  });
}

async function delProxy(index: number): Promise<void> {
  const list = proxiesList();
  const proxy = list[index];
  if (!proxy) return;
  const ok = await confirmDialog({
    title: "删除代理",
    message: `删除代理「${proxy.name || `#${index + 1}`}」？`,
    okText: "删除",
    danger: true,
  });
  if (!ok) return;
  selected.set(-1);
  await applyEdit((l) => l.splice(index, 1));
}

// ---------------------------------------------------------------------------
// 代理对话框
// ---------------------------------------------------------------------------

const proxyOpen = signal(false);
const proxyDraft = signal<ProxyEntry | null>(null);
const proxyTitle = signal("");
const proxyError = signal("");
const proxyType = signal("tcp");
let proxyApply: () => void = () => {};
let proxyOriginal: ProxyEntry | null = null;
let proxyOthers: string[] = [];

function openProxyDialog(
  proxy: ProxyEntry,
  title: string,
  opts: { apply?: () => void; original?: ProxyEntry } = {},
): void {
  proxyOthers = proxiesList()
    .filter((p) => p !== proxy && p !== opts.original)
    .map((p) => p.name);
  proxyApply = opts.apply ?? (() => {});
  proxyOriginal = opts.original ?? null;
  proxyTitle.set(title);
  proxyError.set("");
  proxyDraft.set(deepClone(proxy));
  proxyType.set(proxy.type ?? "tcp");
  proxyOpen.set(true);
}

/** 对话框里的编辑草稿。 */
function pd(): ProxyEntry {
  return proxyDraft()!;
}

function setProxy(patch: Partial<ProxyEntry>): void {
  proxyDraft.update((prev) => (prev ? { ...prev, ...patch } : prev));
}

export function ProxyDialog() {
  const close = () => proxyOpen.set(false);

  const save = () => {
    const p = pd();
    const name = String(p.name ?? "").trim();
    if (!name) {
      proxyError.set("代理名称不能为空");
      return;
    }
    if (proxyOthers.includes(name)) {
      proxyError.set(`代理名「${name}」已被其它代理使用`);
      return;
    }
    const ptype = proxyType();
    const localPort = toInt(p.localPort, 0);
    if (localPort <= 0 || localPort >= 65536) {
      proxyError.set("本地端口必须是 1-65535 的整数");
      return;
    }
    const remotePort = toInt(p.remotePort, 0);
    if (ptype === "tcp" || ptype === "udp") {
      if (remotePort <= 0 || remotePort >= 65536) {
        proxyError.set("tcp/udp 代理必须填写远程端口（1-65535）");
        return;
      }
    } else {
      delete p.remotePort;
    }
    writeBack(p, ptype);
    const original = proxyOriginal;
    proxyOpen.set(false);
    if (original) {
      void applyEdit((list) => {
        const idx = list.indexOf(original);
        if (idx >= 0) list[idx] = p;
      });
    } else {
      proxyApply();
    }
  };

  const isWeb = () => WEB_TYPES.includes(proxyType());
  const isSecret = () => SECRET_TYPES.includes(proxyType());
  const isGroup = () => GROUP_TYPES.includes(proxyType());
  const isTcpUdp = () => proxyType() === "tcp" || proxyType() === "udp";

  return (
    <Modal
      open={proxyOpen()}
      onOpenChange={(open) => (open ? undefined : close())}
      title={proxyTitle()}
      width={640}
      scroll
      footer={
        <ModalFooter error={proxyError()}>
          <Button variant="outline" onPress={close}>
            取消
          </Button>
          <Button onPress={save}>保存</Button>
        </ModalFooter>
      }
    >
      <If when={proxyDraft()}>
        <View class="flex-col gap-3">
          <Section title="基本信息">
            <Field label="名称">
              <Input
      class="flex-1" value={pd().name ?? ""} onChange={(v) => setProxy({ name: v })} />
            </Field>
            <Field label="类型">
              <Select
                class="w-40"
                items={["tcp", "udp", "http", "https", "stcp", "sudp", "xtcp"].map((t) => ({
                  value: t,
                  title: t,
                }))}
                value={proxyType()}
                onChange={(v) => {
                  proxyType.set(v);
                  setProxy({ type: v });
                }}
              />
            </Field>
            <Field label="本地 IP">
              <Input
      class="flex-1" value={pd().localIP ?? ""} placeholder="127.0.0.1" onChange={(v) => setProxy({ localIP: v })} />
            </Field>
            <Field label="本地端口">
              <Input
                class="w-24"
                value={entryValue(pd().localPort)}
                placeholder="80"
                onChange={(v) => setProxy({ localPort: toInt(v, 0) || undefined })}
              />
            </Field>
            <If when={isTcpUdp()}>
              <Field label="远程端口">
                <Input
                  class="w-24"
                  value={entryValue(pd().remotePort)}
                  placeholder="6000"
                  onChange={(v) => setProxy({ remotePort: toInt(v, 0) || undefined })}
                />
              </Field>
            </If>
          </Section>

          <If when={isWeb()}>
            <Section title="Web 访问">
              <Field label="域名">
                <Input
      class="flex-1"
                  value={entryValue(pd().customDomains)}
                  placeholder="a.example.com, b.example.com"
                  onChange={(v) => setProxy({ customDomains: splitList(v) })}
                />
              </Field>
              <Field label="子域名">
                <Input
      class="flex-1" value={pd().subdomain ?? ""} onChange={(v) => setProxy({ subdomain: v })} />
              </Field>
              <Field label="账号">
                <Input
      class="flex-1" value={pd().httpUser ?? ""} onChange={(v) => setProxy({ httpUser: v })} />
              </Field>
              <Field label="密码">
                <Input
      class="flex-1" value={pd().httpPassword ?? ""} onChange={(v) => setProxy({ httpPassword: v })} />
              </Field>
              <Field label="Host 改写">
                <Input
      class="flex-1" value={pd().hostHeaderRewrite ?? ""} onChange={(v) => setProxy({ hostHeaderRewrite: v })} />
              </Field>
            </Section>
          </If>

          <If when={isSecret()}>
            <Section title="安全通道">
              <Field label="密钥">
                <Input
      class="flex-1" value={pd().secretKey ?? ""} onChange={(v) => setProxy({ secretKey: v })} />
              </Field>
            </Section>
          </If>

          <If when={isGroup()}>
            <Section title="分组">
              <Field label="分组名">
                <Input
      class="flex-1" value={pd().group ?? ""} onChange={(v) => setProxy({ group: v })} />
              </Field>
              <Field label="分组密钥">
                <Input
      class="flex-1" value={pd().groupKey ?? ""} onChange={(v) => setProxy({ groupKey: v })} />
              </Field>
            </Section>
          </If>

          <Section title="传输">
            <Field label="加密">
              <Switch
                checked={toBool(pd().transport?.useEncryption)}
                onChange={(v) => setProxy({ transport: { ...(pd().transport ?? {}), useEncryption: v } })}
              />
            </Field>
            <Field label="压缩">
              <Switch
                checked={toBool(pd().transport?.useCompression)}
                onChange={(v) => setProxy({ transport: { ...(pd().transport ?? {}), useCompression: v } })}
              />
            </Field>
          </Section>
        </View>
      </If>
    </Modal>
  );
}

/** 与类型无关的键会被清除，保持配置干净。 */
function writeBack(p: ProxyEntry, ptype: string): void {
  if (!WEB_TYPES.includes(ptype)) {
    delete p.customDomains;
    delete p.subdomain;
    delete p.httpUser;
    delete p.httpPassword;
    delete p.hostHeaderRewrite;
  } else if (!p.hostHeaderRewrite) {
    delete p.hostHeaderRewrite;
  }
  if (!SECRET_TYPES.includes(ptype)) delete p.secretKey;
  if (!GROUP_TYPES.includes(ptype)) {
    delete p.group;
    delete p.groupKey;
  }
}
