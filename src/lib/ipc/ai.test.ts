import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
const listenMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/event", () => ({ listen: listenMock }));

import {
  aiChatStream,
  aiTestConnection,
  aiToolExecute,
  aiToolSpecs,
  onAiStream,
  onAiToolCall,
} from "./ai";

describe("ai ipc", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    listenMock.mockReset();
  });

  it("maps test connection to snake_case command with camelCase args", async () => {
    invokeMock.mockResolvedValue(["gpt-4o"]);
    await aiTestConnection("openai", "https://api.example.com/v1", "k");
    expect(invokeMock).toHaveBeenCalledWith("ai_test_connection", {
      protocol: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "k",
    });
  });

  it("maps chat stream with requestId and messages", async () => {
    invokeMock.mockResolvedValue(undefined);
    const request = {
      requestId: "r1",
      protocol: "anthropic" as const,
      baseUrl: "https://api.anthropic.com",
      model: "claude-sonnet-4",
      apiKey: "k",
      messages: [{ role: "user", content: "hi" }],
    };
    await aiChatStream(request);
    expect(invokeMock).toHaveBeenCalledWith("ai_chat_stream", { request });
  });

  it("subscribes to ai://stream and forwards the payload", async () => {
    let captured: ((event: { payload: unknown }) => void) | undefined;
    listenMock.mockImplementation((_name: string, handler: typeof captured) => {
      captured = handler;
      return () => undefined;
    });
    const seen: unknown[] = [];
    await onAiStream((chunk) => seen.push(chunk));
    expect(listenMock).toHaveBeenCalledWith("ai://stream", expect.any(Function));
    captured?.({ payload: { requestId: "r1", delta: "你", done: false } });
    expect(seen).toEqual([{ requestId: "r1", delta: "你", done: false }]);
  });

  it("fetches the tool registry from the Rust single source of truth", async () => {
    invokeMock.mockResolvedValue([{ name: "host.facts.get", description: "", risk: "readOnly", parameters: {} }]);
    const specs = await aiToolSpecs();
    expect(invokeMock).toHaveBeenCalledWith("ai_tool_specs", undefined);
    expect(specs[0].name).toBe("host.facts.get");
  });

  it("executes a tool call with the call payload nested", async () => {
    invokeMock.mockResolvedValue({ callId: "call-1", output: "{}", truncated: false, exitCode: null, durationMs: null });
    const call = { id: "call-1", name: "monitor.snapshot", arguments: {} };
    const outcome = await aiToolExecute(call);
    expect(invokeMock).toHaveBeenCalledWith("ai_tool_execute", { call });
    expect(outcome.callId).toBe("call-1");
  });

  it("subscribes to ai://tool-call and forwards the payload", async () => {
    let captured: ((event: { payload: unknown }) => void) | undefined;
    listenMock.mockImplementation((_name: string, handler: typeof captured) => {
      captured = handler;
      return () => undefined;
    });
    const seen: unknown[] = [];
    await onAiToolCall((event) => seen.push(event));
    expect(listenMock).toHaveBeenCalledWith("ai://tool-call", expect.any(Function));
    captured?.({ payload: { requestId: "r1", call: { id: "call_1", name: "host_facts_get", arguments: { sessionId: "ssh-1" } } } });
    expect(seen).toEqual([
      { requestId: "r1", call: { id: "call_1", name: "host_facts_get", arguments: { sessionId: "ssh-1" } } },
    ]);
  });
});
