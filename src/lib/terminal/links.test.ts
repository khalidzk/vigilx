import { describe, expect, it } from "vitest";
import { isSafeUrl, PATH_PATTERN, trimLinkText, URL_PATTERN } from "./links";

describe("terminal links", () => {
  it("matches http(s) urls and trims trailing punctuation", () => {
    const text = "open https://example.com/a?b=1. Also http://localhost:8080/path";
    const matches = [...text.matchAll(URL_PATTERN)].map((match) => match[0]);
    expect(matches).toEqual(["https://example.com/a?b=1", "http://localhost:8080/path"]);
    expect(trimLinkText("https://example.com/,")).toBe("https://example.com/");
  });

  it("accepts only http and https urls", () => {
    expect(isSafeUrl("https://example.com")).toBe(true);
    expect(isSafeUrl("http://127.0.0.1:2222")).toBe(true);
    expect(isSafeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeUrl("not-a-url")).toBe(false);
  });

  it("recognises common unix and windows paths", () => {
    const text = "see /var/log/app.log and C:\\work\\file.txt";
    const matches = [...text.matchAll(PATH_PATTERN)].map((match) => match[0]);
    expect(matches).toEqual(["/var/log/app.log", "C:\\work\\file.txt"]);
  });
});
