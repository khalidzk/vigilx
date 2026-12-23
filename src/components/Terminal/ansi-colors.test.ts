import { Terminal } from "@xterm/headless";
import { describe, expect, it } from "vitest";

// 真实 xterm 解析器（headless）：验证 ANSI SGR 颜色确实落到缓冲区单元格，而不是只看字节透传。
describe("xterm ANSI color rendering", () => {
  it("paints SGR red text and resets to default foreground", async () => {
    const terminal = new Terminal({ cols: 16, rows: 2, allowProposedApi: true });
    await new Promise<void>((resolve) => terminal.write("\u001b[31mred\u001b[0m plain", resolve));

    const line = terminal.buffer.active.getLine(0);
    expect(line).not.toBeNull();
    const red = line!.getCell(0)!;
    expect(red.getChars()).toBe("r");
    expect(red.isFgPalette()).toBe(true);
    expect(red.getFgColor()).toBe(1);

    const plain = line!.getCell(4)!;
    expect(plain.getChars()).toBe("p");
    expect(plain.isFgDefault()).toBe(true);
  });
});
