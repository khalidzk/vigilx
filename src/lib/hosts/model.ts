/** agent 认证在 S1b（跳板 / 代理）接入；当前仅密码与私钥。 */
export type AuthKind = "password" | "key";
export type ProxyKind = "socks5" | "http";

export interface HostGroup {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
}

export interface HostRecord {
  id: string;
  groupId: string | null;
  name: string;
  address: string;
  port: number;
  user: string;
  authKind: AuthKind;
  /** keyring 引用 id；agent 认证为 null。 */
  credentialRef: string | null;
  /** 私钥文件路径（key 认证）；永不入库明文口令。 */
  keyPath: string | null;
  jumpHostId: string | null;
  proxyKind: ProxyKind | null;
  proxyAddress: string | null;
  proxyPort: number | null;
  sortOrder: number;
}

export interface HostInput {
  groupId: string | null;
  name: string;
  address: string;
  port: number;
  user: string;
  authKind: AuthKind;
  /** 新密码 / 口令；null 表示保留原凭据（编辑时）。 */
  secret: string | null;
  keyPath: string | null;
}

export type HostFieldErrors = Partial<
  Record<"name" | "address" | "port" | "user" | "secret" | "keyPath", string>
>;

/** 新建 / 编辑时的字段校验；返回 i18n 键。 */
export function validateHostInput(input: HostInput): HostFieldErrors {
  const errors: HostFieldErrors = {};
  if (!input.name.trim()) errors.name = "hosts.error.nameRequired";
  if (!input.address.trim()) errors.address = "hosts.error.addressRequired";
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    errors.port = "hosts.error.portInvalid";
  }
  if (!input.user.trim()) errors.user = "hosts.error.userRequired";
  if (input.authKind === "password" && input.secret !== null && !input.secret.trim()) {
    errors.secret = "hosts.error.secretRequired";
  }
  if (input.authKind === "key") {
    if (!input.keyPath?.trim()) errors.keyPath = "hosts.error.keyPathRequired";
    if (input.secret !== null && !input.secret.trim()) errors.secret = "hosts.error.passphraseRequired";
  }
  return errors;
}
