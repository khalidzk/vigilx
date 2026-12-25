import { describe, expect, it } from "vitest";
import { isDangerousCommand } from "./dangerous";

describe("isDangerousCommand", () => {
  it("flags destructive patterns regardless of spacing and case", () => {
    expect(isDangerousCommand("rm -rf /")).toBe(true);
    expect(isDangerousCommand("sudo RM  -Rf /var/log")).toBe(true);
    expect(isDangerousCommand("mkfs.ext4 /dev/sda1")).toBe(true);
    expect(isDangerousCommand("dd if=/dev/zero of=/dev/sda")).toBe(true);
    expect(isDangerousCommand("shutdown -h now")).toBe(true);
    expect(isDangerousCommand("reboot")).toBe(true);
    expect(isDangerousCommand("chmod -R 777 /")).toBe(true);
    expect(isDangerousCommand(":(){ :|:& };:")).toBe(true);
    expect(isDangerousCommand("systemctl stop sshd")).toBe(true);
  });

  it("flags commands that contain a destructive pattern after a pipe or separator", () => {
    expect(isDangerousCommand("cd /tmp && rm -rf ./*")).toBe(true);
    expect(isDangerousCommand("echo hi; shutdown now")).toBe(true);
  });

  it("does not flag ordinary commands with similar substrings", () => {
    expect(isDangerousCommand("rm -f /tmp/single-file.log")).toBe(false);
    expect(isDangerousCommand("ls -la")).toBe(false);
    expect(isDangerousCommand("grep -r shutdown /var/log")).toBe(false);
    expect(isDangerousCommand("df -h")).toBe(false);
    expect(isDangerousCommand("")).toBe(false);
  });
});
