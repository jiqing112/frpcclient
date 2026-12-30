// TOML 往返测试：frpc 配置的解析、修改与序列化。

import { expect, test } from "nsh/test";
import { parse, stringify, TomlDatetime, clean } from "./src/lib/toml";
import { listProfiles, loadProfile, removeProfile, saveProfile } from "./src/lib/backend";

test("parses scalars, tables and arrays of tables", () => {
  const src = [
    'serverAddr = "frps.example.com"',
    "serverPort = 7000",
    "loginFailExit = false",
    "",
    "[auth]",
    'method = "token"',
    'token = "abc"',
    "",
    "[transport]",
    'protocol = "tcp"',
    "",
    "  [transport.tls]",
    "  enable = true",
    "",
    "[[proxies]]",
    'name = "ssh"',
    'type = "tcp"',
    "localPort = 22",
    "remotePort = 6022",
    "",
    "[[proxies]]",
    'name = "web"',
    'type = "http"',
    'customDomains = ["a.com", "b.com"]',
    "",
  ].join("\n");
  const t = parse(src);
  expect(t.serverAddr).toBe("frps.example.com");
  expect(t.serverPort).toBe(7000);
  expect(t.loginFailExit).toBe(false);
  expect((t.auth as Record<string, unknown>).token).toBe("abc");
  expect((t.transport as Record<string, unknown>).protocol).toBe("tcp");
  const tls = (t.transport as Record<string, unknown>).tls as Record<string, unknown>;
  expect(tls.enable).toBe(true);
  const proxies = t.proxies as Array<Record<string, unknown>>;
  expect(proxies.length).toBe(2);
  expect(proxies[0].remotePort).toBe(6022);
  expect(proxies[1].customDomains).toEqual(["a.com", "b.com"]);
});

test("round-trips unknown fields", () => {
  const src = [
    'serverAddr = "a.com"',
    "",
    "[auth]",
    'token = "t"',
    'plugin = "static_file"',
    "",
    "[extra]",
    'healthCheck = { interval = 30, path = "/health" }',
    "",
  ].join("\n");
  const out = stringify(parse(src));
  const again = parse(out);
  expect((again.auth as Record<string, unknown>).plugin).toBe("static_file");
  const extra = again.extra as Record<string, unknown>;
  const healthCheck = extra.healthCheck as Record<string, unknown>;
  expect(healthCheck.interval).toBe(30);
});

test("serializes nested tables and table arrays", () => {
  const out = stringify({
    serverAddr: "a.com",
    transport: { protocol: "kcp", tls: { enable: true } },
    proxies: [{ name: "p1", type: "tcp", remotePort: 6000 }],
  } as never);
  expect(out).toContain("[transport]");
  expect(out).toContain("[transport.tls]");
  expect(out).toContain("[[proxies]]");
  const t = parse(out);
  expect(((t.transport as Record<string, unknown>).tls as Record<string, unknown>).enable).toBe(true);
  expect((t.proxies as Array<Record<string, unknown>>)[0].remotePort).toBe(6000);
});

test("keeps comments-out values and datetimes", () => {
  const t = parse(`a = 1 # 行尾注释\nb = { x = 1, y = "two" }\nc = 2024-01-02T03:04:05Z\n`);
  expect(t.a).toBe(1);
  expect((t.b as Record<string, unknown>).y).toBe("two");
  expect(t.c instanceof TomlDatetime).toBe(true);
  expect(stringify(t as never)).toContain("2024-01-02T03:04:05Z");
});

test("clean drops empty values but keeps false and zero", () => {
  const cleaned = clean({ a: "", b: {}, c: [], d: false, e: 0, f: "x" } as never) as Record<string, unknown>;
  expect(cleaned.a).toBeUndefined();
  expect(cleaned.b).toBeUndefined();
  expect(cleaned.d).toBe(false);
  expect(cleaned.e).toBe(0);
  expect(cleaned.f).toBe("x");
});

test("reports parse errors", () => {
  let failed = false;
  try {
    parse(`a = "未闭合`);
  } catch {
    failed = true;
  }
  expect(failed).toBe(true);
});

test("round-trips a real-world frpc.toml", () => {
  const src = [
    'serverAddr = "127.0.0.1"',
    "serverPort = 7000",
    "",
    "[[proxies]]",
    'name = "test-tcp"',
    'type = "tcp"',
    'localIP = "127.0.0.1"',
    "localPort = 22",
    "remotePort = 6000",
    "",
  ].join("\n");
  const t = parse(src);
  // 模拟 UI 修改服务器地址后整体回写
  (t as Record<string, unknown>).serverAddr = "1.2.3.4";
  const out = stringify(t as never);
  const again = parse(out);
  expect(again.serverAddr).toBe("1.2.3.4");
  expect(again.serverPort).toBe(7000);
  const proxies = again.proxies as Array<Record<string, unknown>>;
  expect(proxies[0].name).toBe("test-tcp");
  expect(proxies[0].localPort).toBe(22);
  expect(proxies[0].remotePort).toBe(6000);
});

test("fs grants allow portable profile persistence", async () => {
  // capabilities.fs 声明后，数据目录（exe 同目录 / 回退数据目录）可写
  const name = "grant-smoke-test";
  await saveProfile(name, { serverAddr: "127.0.0.1", serverPort: 7000 });
  const names = await listProfiles();
  expect(names).toContain(name);
  const { data, error } = await loadProfile(name);
  expect(error).toBeUndefined();
  expect(data?.serverAddr).toBe("127.0.0.1");
  await removeProfile(name);
  expect((await listProfiles())).not.toContain(name);
});
