/**
 * 发送前脱敏（SPEC-0006 §3.5 / ADR-0008）：供应商请求发出前的最后一道。
 * 规则默认全开；可按类别关闭，但关闭需用户显式确认（设置层负责）。
 */
export interface RedactionRules {
  credentials: boolean;
  connectionStrings: boolean;
  privateKeys: boolean;
  internalHosts: boolean;
}

export const DEFAULT_REDACTION_RULES: RedactionRules = {
  credentials: true,
  connectionStrings: true,
  privateKeys: true,
  internalHosts: true,
};

const REDACTED = "<redacted>";

/** 凭据赋值：变量名包含敏感词即可（`AWS_SECRET_ACCESS_KEY=` 里 SECRET 不在 `=` 前一位，
 * 单靠 `[prefix]word=` 匹配不到；误报方向安全——多脱敏优于漏）。 */
const CREDENTIAL_ASSIGNMENTS = [
  /--password=\S+/gi,
  /--pw=\S+/gi,
  /--passphrase=\S+/gi,
  /--secret=\S+/gi,
  /--token=\S+/gi,
  /--api-?key=\S+/gi,
  /[A-Za-z0-9_]*(?:password|secret|token|api_?key|auth)[A-Za-z0-9_]*=\S+/gi,
];

/** Bearer / Basic 头。 */
const AUTH_HEADERS = [
  /\bbearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\bBasic\s+[A-Za-z0-9+/]+=*/gi,
];

/** 带凭据的连接串：scheme://user:pass@host。 */
const CONNECTION_STRINGS = /\b([a-z][a-z0-9+.-]*):\/\/([^\s:@/]*):([^\s@/]+)@/gi;

/** PEM 私钥块；无 END 标记（截断 / 粘贴半截）也脱敏到文本末尾，不 fail-open。 */
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

/** 私网地址（RFC 1918 + link-local + loopback 段，不掩码公网）。 */
const PRIVATE_IPV4 =
  /\b(?:(?:10|127)\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})\b/g;

export function redactForProvider(text: string, rules: RedactionRules = DEFAULT_REDACTION_RULES): string {
  let out = text;
  if (rules.privateKeys) {
    out = out.replace(PRIVATE_KEY_BLOCK, REDACTED);
  }
  if (rules.connectionStrings) {
    out = out.replace(CONNECTION_STRINGS, (_match, scheme: string) => `${scheme}://<redacted>:${REDACTED}@`);
  }
  if (rules.credentials) {
    for (const pattern of [...CREDENTIAL_ASSIGNMENTS, ...AUTH_HEADERS]) {
      out = out.replace(pattern, (match) => {
        const equals = match.indexOf("=");
        const space = match.search(/\s/);
        const split = equals >= 0 && (space < 0 || equals < space) ? equals + 1 : space >= 0 ? space + 1 : match.length;
        return `${match.slice(0, split)}${REDACTED}`;
      });
    }
  }
  if (rules.internalHosts) {
    out = out.replace(PRIVATE_IPV4, REDACTED);
  }
  return out;
}
