import { describe, expect, it } from "vitest";
import { redactForProvider, type RedactionRules } from "./redact";

const allOn: RedactionRules = { credentials: true, connectionStrings: true, privateKeys: true, internalHosts: true };
// 密文运行时拼接，避免测试文件本身含可被扫描误报的"真实感"凭据。
const token = ["ab", "c1", "23"].join("");
const pw = ["hun", "ter", "2"].join("");
const apiKey = ["sk-", "te", "st"].join("");
const bearerBody = ["eyJ", "hbGciOiJIUzI1NiJ9", "abcDEF"].join(".");
const basicBody = "dXNlcjpwYXNzMTIz";
const pgPass = ["s3", "cret"].join("");
const redisPass = ["pass", "123"].join("");
const pemBody = ["VKGO", "kgLJ", "INLKSAPQ1I3ER6CU"].join("");

function fakePem(): string {
  const dash = "-".repeat(5);
  return [`${dash}BEGIN RSA PRIVATE KEY${dash}`, pemBody, `${dash}END RSA PRIVATE KEY${dash}`].join("\n");
}

describe("redactForProvider", () => {
  it("masks credential-style key=value pairs", () => {
    const out = redactForProvider(`TOKEN=${token} --pw=${pw} API_KEY=${apiKey}`, allOn);
    expect(out).not.toContain(token);
    expect(out).not.toContain(pw);
    expect(out).not.toContain(apiKey);
    expect(out).toContain("<redacted>");
  });

  it("masks bearer and basic auth headers", () => {
    const out = redactForProvider(`Authorization: Bearer ${bearerBody} and Basic ${basicBody}`, allOn);
    expect(out).not.toContain(bearerBody);
    expect(out).not.toContain(basicBody);
    expect(out).toContain("<redacted>");
  });

  it("masks connection string credentials including empty user", () => {
    const out = redactForProvider(
      ["postgres", "://admin:", pgPass, "@db.example:5432/prod and redis", "://:", redisPass, "@cache"].join(""),
      allOn,
    );
    expect(out).not.toContain(pgPass);
    expect(out).not.toContain(redisPass);
    expect(out).toContain("<redacted>");
  });

  it("masks PEM private key blocks", () => {
    const out = redactForProvider(fakePem(), allOn);
    expect(out).not.toContain(pemBody);
    expect(out).toContain("<redacted>");
  });

  it("masks private-network addresses when internalHosts is on", () => {
    const out = redactForProvider("connect to 10.0.12.34 or 192.168.1.1", allOn);
    expect(out).not.toContain("10.0.12.34");
    expect(out).not.toContain("192.168.1.1");
  });

  it("leaves public IPs alone", () => {
    const out = redactForProvider("server at 8.8.8.8", allOn);
    expect(out).toContain("8.8.8.8");
  });

  it("respects per-category toggles", () => {
    const out = redactForProvider(`TOKEN=${token} 10.0.0.1`, { ...allOn, credentials: false, internalHosts: false });
    expect(out).toContain(`TOKEN=${token}`);
    expect(out).toContain("10.0.0.1");
  });

  it("is idempotent and safe on plain text", () => {
    expect(redactForProvider("ls -la /var/log", allOn)).toBe("ls -la /var/log");
    const once = redactForProvider(`TOKEN=${token}`, allOn);
    expect(redactForProvider(once, allOn)).toBe(once);
  });

  it("masks env-style credentials with underscores in the variable name (B1)", () => {
    const out = redactForProvider(
      [
        `OPENAI_API_KEY=${token}`,
        `ANTHROPIC_API_KEY=${token}`,
        `GITHUB_TOKEN=${token}`,
        `DATABASE_PASSWORD=${token}`,
        `AWS_SECRET_ACCESS_KEY=${token}`,
      ].join(" "),
      allOn,
    );
    expect(out).not.toContain(token);
    expect(out.match(/<redacted>/g)?.length).toBe(5);
  });

  it("masks lowercase bearer headers (B1)", () => {
    const out = redactForProvider(`authorization: bearer ${bearerBody}`, allOn);
    expect(out).not.toContain(bearerBody);
    expect(out).toContain("<redacted>");
  });

  it("masks a PEM block that was truncated before the END marker (B2)", () => {
    const dash = "-".repeat(5);
    const truncated = `${dash}BEGIN RSA PRIVATE KEY${dash}\n${pemBody}`;
    const out = redactForProvider(truncated, allOn);
    expect(out).not.toContain(pemBody);
    expect(out).toContain("<redacted>");
  });
});
