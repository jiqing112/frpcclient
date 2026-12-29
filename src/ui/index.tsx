// UI 组件层：shadcn/ui 语义，构建在 nsh/base 的无样式组件之上。
// 颜色与圆角全部来自主题令牌（theme.json），间距使用 Tailwind 的 4px 体系。

import type { JSX, StyleProp, ViewStyle } from "nsh";
import { colorScheme, Overlay, token } from "nsh";
import { Image, Scroll, signal, Text, View } from "nsh";
import {
  Button as BaseButton,
  Checkbox as BaseCheckbox,
  Dialog,
  Input as BaseInput,
  Select as BaseSelect,
  Switch as BaseSwitch,
} from "nsh/base";

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// 图标（内联 SVG，随主题色变化）
// ---------------------------------------------------------------------------

const ICON_PATHS = {
  plus: ["M12 5v14", "M5 12h14"],
  x: ["M18 6 6 18", "m6 6 12 12"],
  chevronDown: ["m6 9 6 6 6-6"],
  check: ["M20 6 9 17l-5-5"],
  play: ["M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86a1 1 0 0 0-1.5.86Z"],
  stop: ["M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z"],
  rotate: ["M21 12a9 9 0 1 1-2.64-6.36L21 8", "M21 3v5h-5"],
  folder: [
    "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  ],
  trash: ["M3 6h18", "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2", "M10 11v6", "M14 11v6"],
  pencil: ["M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"],
  download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m7 10 5 5 5-5", "M12 15V3"],
  upload: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m17 8-5-5-5 5", "M12 3v12"],
  copy: [
    "M8 10a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10Z",
    "M4 16H3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
  ],
  more: ["M4 12h.01", "M12 12h.01", "M20 12h.01"],
  server: [
    "M5 3h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z",
    "M5 13h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Z",
    "M7 7h.01", "M7 17h.01",
  ],
} as const;

export type IconName = keyof typeof ICON_PATHS;

export function Icon(props: {
  name: IconName;
  size?: number;
  color?: string;
  filled?: boolean;
  class?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const size = props.size ?? 16;
  const src = () => {
    const dark = colorScheme() === "dark";
    const fallback = dark ? "#a1a1aa" : "#71717a";
    const color = props.color
      ? props.color.startsWith("token:")
        ? token(props.color.slice(6) as never)
        : props.color
      : fallback;
    const stroke = props.filled ? "none" : color;
    const fill = props.filled ? color : "none";
    const paths = ICON_PATHS[props.name]
      .map((d) => `<path d="${d}"/>`)
      .join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  };
  return (
    <Image
      src={src()}
      class={props.class}
      style={props.style ?? { width: size, height: size }}
    />
  );
}

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

export type ButtonVariant = "default" | "secondary" | "outline" | "ghost" | "destructive";
export type ButtonSize = "sm" | "default" | "icon" | "icon-sm";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  default: "bg-primary text-primary-foreground shadow-xs hover:bg-primary/90",
  secondary: "bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80",
  outline: "border border-input bg-background text-foreground shadow-xs hover:bg-accent hover:text-accent-foreground",
  ghost: "text-foreground hover:bg-accent hover:text-accent-foreground",
  destructive: "bg-destructive text-white shadow-xs hover:bg-destructive/90",
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  default: "h-9 px-4 py-2",
  sm: "h-8 gap-1.5 px-3 text-xs",
  icon: "size-9",
  "icon-sm": "size-8",
};

export function Button(props: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  onPress?: () => void;
  disabled?: boolean;
  class?: string;
  accessibilityLabel?: string;
  children?: JSX.Element;
}) {
  return (
    <BaseButton
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      class={cn(
        "inline-flex flex-row items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50",
        BUTTON_VARIANTS[props.variant ?? "default"],
        BUTTON_SIZES[props.size ?? "default"],
        props.class,
      )}
    >
      {props.children}
    </BaseButton>
  );
}

// ---------------------------------------------------------------------------
// Input / Switch / Checkbox
// ---------------------------------------------------------------------------

export function Input(props: {
  value?: string;
  defaultValue?: string;
  placeholder?: string;
  onChange?: (value: string) => void;
  onSubmit?: (text: string) => void;
  masked?: boolean;
  class?: string;
  disabled?: boolean;
}) {
  return (
    <BaseInput
      value={props.value}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder}
      masked={props.masked}
      autoCapitalize="none"
      autoCorrect={false}
      submitBehavior="submit"
      onSubmit={props.onSubmit ? ({ text }) => props.onSubmit!(text) : undefined}
      disabled={props.disabled}
      class={cn(
        "h-9 rounded-md border border-input bg-transparent px-3 text-sm text-foreground shadow-xs placeholder:text-muted-foreground focus:border-ring",
        props.class,
      )}
      onChange={props.onChange ? ({ value }) => props.onChange!(value) : undefined}
    />
  );
}

export function Switch(props: {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <BaseSwitch
      checked={props.checked}
      disabled={props.disabled}
      onChange={({ checked }) => props.onChange?.(checked)}
      class="flex-row items-center gap-3"
      trackClass="h-5 w-9 rounded-full bg-input p-0.5 transition-colors checked:bg-primary"
      thumbClass="size-4 rounded-full bg-background shadow-sm transition-transform checked:translate-x-4"
    >
      {props.label ? <Text class="text-sm text-foreground">{props.label}</Text> : undefined}
    </BaseSwitch>
  );
}

export function Checkbox(props: {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <BaseCheckbox
      checked={props.checked}
      disabled={props.disabled}
      onChange={({ checked }) => props.onChange?.(checked)}
      class="flex-row items-center gap-2"
      indicatorClass="group size-4 items-center justify-center rounded-[4px] border border-input transition-colors checked:border-primary checked:bg-primary"
      indicator={
        <Icon name="check" size={12} color={token("primary-foreground")} class="opacity-0 group-checked:opacity-100" />
      }
    >
      {props.label ? <Text class="text-sm text-foreground">{props.label}</Text> : undefined}
    </BaseCheckbox>
  );
}

// ---------------------------------------------------------------------------
// Select
// ---------------------------------------------------------------------------

export function Select(props: {
  items: Array<{ value: string; title: string }>;
  value: string | null;
  onChange?: (value: string) => void;
  placeholder?: string;
  class?: string;
}) {
  return (
    <BaseSelect
      items={props.items}
      value={props.value}
      placeholder={props.placeholder}
      onChange={({ value }) => props.onChange?.(value ?? "")}
      class={cn("h-9", props.class)}
      popupClass="w-[var(--nsh-anchor-width,180px)] min-w-[120px] rounded-md border border-border bg-popover p-1 shadow-md"
      itemClass="rounded-sm px-2 py-1.5 text-sm focus:bg-accent selected:bg-accent"
      trigger={
        <View class="h-full flex-row items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 shadow-xs">
          <If when={props.value}>
            {(v) => <Text class="text-sm text-foreground">{titleOf(props.items, v())}</Text>}
          </If>
          <If when={!props.value}>
            <Text class="text-sm text-muted-foreground">{props.placeholder ?? "选择"}</Text>
          </If>
          <Icon name="chevronDown" size={14} />
        </View>
      }
    />
  );
}

function titleOf(items: Array<{ value: string; title: string }>, value: string): string {
  return items.find((i) => i.value === value)?.title ?? value;
}

// ---------------------------------------------------------------------------
// Badge
// ---------------------------------------------------------------------------

export type BadgeTone = "muted" | "success" | "destructive";

export function Badge(props: { tone?: BadgeTone; children: JSX.Element }) {
  const tone = props.tone ?? "muted";
  const tones: Record<BadgeTone, string> = {
    muted: "bg-muted text-muted-foreground",
    success: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    destructive: "bg-destructive/10 text-destructive",
  };
  return (
    <View class={cn("flex-row items-center rounded-md px-2 py-0.5 text-xs font-medium", tones[tone])}>
      <Text class="text-xs font-medium text-foreground">{props.children}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 表单：分区与行
// ---------------------------------------------------------------------------

export function Section(props: { title: string; children?: JSX.Element }) {
  return (
    <View class="flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <Text class="text-sm font-semibold text-foreground">{props.title}</Text>
      <View class="flex-col gap-3">{props.children}</View>
    </View>
  );
}

export function Field(props: { label: string; children?: JSX.Element }) {
  return (
    <View class="flex-row items-center gap-3">
      <Text class="w-24 shrink-0 text-sm text-muted-foreground">{props.label}</Text>
      <View class="flex-1 flex-row items-center">{props.children}</View>
    </View>
  );
}

export function FieldRow(props: { children?: JSX.Element }) {
  return <View class="flex-row items-center gap-3">{props.children}</View>;
}

// ---------------------------------------------------------------------------
// 弹窗
// ---------------------------------------------------------------------------

export function Modal(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  width?: number;
  scroll?: boolean;
  children?: JSX.Element;
  footer?: JSX.Element;
}) {
  return (
    <Dialog
      open={props.open}
      animation="fade"
      onOpenChange={({ open }) => props.onOpenChange(open)}
      backdropClass="bg-black/40"
      role="dialog"
      accessibilityLabel={props.title}
      class={cn(
        "m-auto flex-col gap-4 rounded-xl border border-border bg-popover p-6 shadow-lg",
        props.scroll ? "max-h-[85%]" : "",
      )}
      style={{ width: props.width ?? 480 }}
    >
      <View class="flex-col gap-1">
        <Text class="text-base font-semibold text-foreground">{props.title}</Text>
        {props.subtitle ? <Text class="text-sm text-muted-foreground">{props.subtitle}</Text> : undefined}
      </View>
      <If when={props.scroll}>
        {() => <Scroll class="max-h-[440px] flex-col gap-3">{props.children}</Scroll>}
      </If>
      <If when={!props.scroll}>{props.children}</If>
      {props.footer}
    </Dialog>
  );
}

export function ModalFooter(props: { error?: string; children?: JSX.Element }) {
  return (
    <View class="flex-row items-center gap-3">
      <If when={Boolean(props.error)}>
        <Text class="flex-1 text-sm text-destructive">{props.error}</Text>
      </If>
      <View class="flex-1" />
      <View class="flex-row items-center gap-2">{props.children}</View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 确认 / 错误对话框（全局单例）
// ---------------------------------------------------------------------------

interface ConfirmRequest {
  title: string;
  message: string;
  okText: string;
  cancelText?: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
  single?: boolean;
}

const confirmRequest = signal<ConfirmRequest | null>(null);

export function confirmDialog(opts: {
  title: string;
  message: string;
  okText?: string;
  cancelText?: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    confirmRequest.set({
      title: opts.title,
      message: opts.message,
      okText: opts.okText ?? "确定",
      cancelText: opts.cancelText ?? "取消",
      danger: opts.danger,
      resolve,
    });
  });
}

export function errorDialog(title: string, message: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    confirmRequest.set({
      title,
      message,
      okText: "知道了",
      resolve,
      single: true,
    });
  });
}

export function ConfirmHost() {
  return (
    <Dialog
      open={confirmRequest() !== null}
      animation="fade"
      onOpenChange={({ open }) => {
        if (!open && confirmRequest()) {
          confirmRequest()!.resolve(false);
          confirmRequest.set(null);
        }
      }}
      backdropClass="bg-black/40"
      role="alertdialog"
      class="m-auto w-[420px] flex-col gap-4 rounded-xl border border-border bg-popover p-6 shadow-lg"
    >
      <If when={confirmRequest()}>
        {(req) => (
          <>
            <View class="flex-col gap-1">
              <Text class="text-base font-semibold text-foreground">{req().title}</Text>
            </View>
            <Text class="text-sm leading-5 text-muted-foreground">{req().message}</Text>
            <View class="flex-row items-center justify-end gap-2">
              <If when={!req().single}>
                <Button
                  variant="outline"
                  onPress={() => {
                    req().resolve(false);
                    confirmRequest.set(null);
                  }}
                >
                  {req().cancelText}
                </Button>
              </If>
              <Button
                variant={req().danger ? "destructive" : "default"}
                onPress={() => {
                  req().resolve(!req().danger);
                  confirmRequest.set(null);
                }}
              >
                {req().okText}
              </Button>
            </View>
          </>
        )}
      </If>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Toast（右上角，自动消失）
// ---------------------------------------------------------------------------

interface ToastItem {
  id: number;
  message: string;
  kind: "info" | "error";
}

const toastItems = signal<ToastItem[]>([]);
let toastSeq = 0;

export function toast(message: string, kind: "info" | "error" = "info"): void {
  const id = ++toastSeq;
  toastItems.update((list) => [...list, { id, message, kind }]);
  setTimeout(() => {
    toastItems.update((list) => list.filter((t) => t.id !== id));
  }, 3200);
}

export function ToastHost() {
  return (
    <Overlay class="top-4 right-4 flex-col items-end gap-2">
      <Each of={toastItems()}>
        {(item) => (
          <View
            class="min-w-[180px] max-w-[360px] flex-row items-center rounded-lg border border-border bg-popover px-4 py-3 shadow-lg"
            classList={{
              "border-destructive/30": item().kind === "error",
            }}
          >
            <Text class="text-sm text-foreground">{item().message}</Text>
          </View>
        )}
      </Each>
    </Overlay>
  );
}

// ---------------------------------------------------------------------------
// Segmented Tabs
// ---------------------------------------------------------------------------

export function Tabs(props: {
  items: Array<{ id: string; label: string }>;
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <View class="flex-row items-center gap-1 rounded-lg bg-muted p-1">
      <Each of={props.items}>
        {(item) => (
          <BaseButton
            onPress={() => props.onChange(item().id)}
            selected={props.value === item().id}
            class={cn(
              "h-7 items-center justify-center rounded-md px-3 transition-colors hover:text-foreground",
              props.value === item().id ? "bg-background shadow-sm" : "",
            )}
          >
            <Text
              class={cn(
                "text-xs font-medium",
                props.value === item().id ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {item().label}
            </Text>
          </BaseButton>
        )}
      </Each>
    </View>
  );
}
