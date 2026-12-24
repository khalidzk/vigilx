import { invokeCommand } from "./client";

export function setCredential(key: string, secret: string): Promise<void> {
  return invokeCommand<void>("credential_set", { key, secret });
}

export function getCredential(key: string): Promise<string | null> {
  return invokeCommand<string | null>("credential_get", { key });
}

export function deleteCredential(key: string): Promise<void> {
  return invokeCommand<void>("credential_delete", { key });
}
