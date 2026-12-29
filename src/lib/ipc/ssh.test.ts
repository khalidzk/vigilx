import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
const listenMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/event", () => ({ listen: listenMock }));

import {
  closePty,
  closeSession,
  connectSsh,
  execSsh,
  onAnyPtyOutput,
  onPtyClosed,
  onPtyOutput,
  openPty,
  resizePty,
  writePty,
} from "./ssh";

describe("ssh client", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    listenMock.mockReset();
  });

  it("maps every command to its snake_case ipc name with camelCase args", async () => {
    invokeMock.mockResolvedValue(undefined);
    const request = { host: "h", port: 22, user: "u", authKind: "password", secret: "x", keyPath: null, proxyKind: null, proxyAddress: null, proxyPort: null, jumpHosts: [], acceptedHostKey: null };
    await connectSsh(request);
    await execSsh("s1", "uptime");
    await openPty("s1", 120, 40);
    await writePty(7, "ls\r");
    await resizePty(7, 100, 30);
    await closePty(7);
    await closeSession("s1");
    expect(invokeMock.mock.calls).toEqual([
      ["connect_ssh", { request }],
      ["exec_ssh", { sessionId: "s1", command: "uptime" }],
      ["open_pty", { sessionId: "s1", columns: 120, rows: 40 }],
      ["write_pty", { channelId: 7, data: "ls\r" }],
      ["resize_pty", { channelId: 7, columns: 100, rows: 30 }],
      ["close_pty", { channelId: 7 }],
      ["close_session", { sessionId: "s1" }],
    ]);
  });

  it("filters global output events by channel id", async () => {
    let captured: ((event: { payload: { channelId: number; dataBase64: string; stderr: boolean } }) => void) | undefined;
    listenMock.mockImplementation((_name: string, handler: typeof captured) => {
      captured = handler;
      return () => undefined;
    });
    const seen: string[] = [];
    await onPtyOutput(42, (event) => seen.push(event.dataBase64));
    captured?.({ payload: { channelId: 41, dataBase64: "a", stderr: false } });
    captured?.({ payload: { channelId: 42, dataBase64: "b", stderr: false } });
    expect(seen).toEqual(["b"]);
    expect(listenMock.mock.calls[0][0]).toBe("terminal://output");
  });

  it("subscribes to closed events", async () => {
    listenMock.mockResolvedValue(() => undefined);
    await onPtyClosed(1, () => undefined);
    expect(listenMock.mock.calls[0][0]).toBe("terminal://closed");
  });

  it("delivers every output event when unfiltered", async () => {
    let captured: ((event: { payload: { channelId: number; dataBase64: string; stderr: boolean } }) => void) | undefined;
    listenMock.mockImplementation((_name: string, handler: typeof captured) => {
      captured = handler;
      return () => undefined;
    });
    const seen: number[] = [];
    await onAnyPtyOutput((event) => seen.push(event.channelId));
    captured?.({ payload: { channelId: 41, dataBase64: "a", stderr: false } });
    captured?.({ payload: { channelId: 42, dataBase64: "b", stderr: false } });
    expect(seen).toEqual([41, 42]);
    expect(listenMock.mock.calls[0][0]).toBe("terminal://output");
  });
});
