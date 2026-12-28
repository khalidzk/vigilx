/** 屏内链接识别（PRD-TERM-004）：http(s) URL 与常见 Unix/Windows 路径。 */
export const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)]/g;
export const PATH_PATTERN = /(?:\/(?:home|usr|etc|var|tmp|opt|root|mnt|media|srv|run)\/[^\s:]+)|(?:[A-Za-z]:\\[^\s:]+)/g;

export function isSafeUrl(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** 去掉路径尾部的标点，避免把日志的逗号/句号吃进链接。 */
export function trimLinkText(text: string): string {
  return text.replace(/[.,;:!?]+$/, "");
}
