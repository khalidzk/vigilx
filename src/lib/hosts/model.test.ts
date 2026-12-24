import { describe, expect, it } from "vitest";
import { validateHostInput } from "./model";

const PLACEHOLDER = "dev-only-placeholder";
const SECRET_REQUIRED = "hosts.error.secretRequired";

const base = {
  groupId: null,
  name: "dev",
  address: "127.0.0.1",
  port: 2222,
  user: "vigilx",
  authKind: "password" as const,
  secret: PLACEHOLDER,
  keyPath: null,
  jumpHostId: null,
  proxyKind: null,
  proxyAddress: null,
  proxyPort: null,
};

describe("validateHostInput", () => {
  it("accepts a complete password host", () => {
    expect(validateHostInput(base)).toEqual({});
  });

  it("requires a secret when creating a password host", () => {
    expect(validateHostInput({ ...base, secret: "" })).toEqual({
      secret: SECRET_REQUIRED,
    });
  });

  it("requires a key path for key auth and keeps an empty passphrase optional on edit", () => {
    expect(validateHostInput({ ...base, authKind: "key", keyPath: "", secret: null })).toEqual({
      keyPath: "hosts.error.keyPathRequired",
    });
    expect(validateHostInput({ ...base, authKind: "key", keyPath: "/tmp/key", secret: null })).toEqual({});
  });

  it("rejects an invalid port and missing address", () => {
    expect(validateHostInput({ ...base, address: "", port: 70000 })).toEqual({
      address: "hosts.error.addressRequired",
      port: "hosts.error.portInvalid",
    });
  });
});
