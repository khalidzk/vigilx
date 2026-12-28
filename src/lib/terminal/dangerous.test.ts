import { describe, expect, it } from "vitest";
import { isDangerousCommand } from "./dangerous";

describe("isDangerousCommand", () => {
  it("flags destructive patterns regardless of spacing and case", () => {
    expect(isDangerousCommand("rm -rf /")).toBe(true);
    expect(isDangerousCommand("sudo RM  -Rf /var/log")).toBe(true);
    expect(isDangerousCommand("rm --recursive --force /")).toBe(true);
    expect(isDangerousCommand("sudo sudo rm -rf /")).toBe(true);
    expect(isDangerousCommand("env FOO=1 rm -rf /")).toBe(true);
    expect(isDangerousCommand("FOO=1 rm -rf /")).toBe(true);
    expect(isDangerousCommand("\\rm -rf /")).toBe(true);
    expect(isDangerousCommand("command rm -rf /")).toBe(true);
    expect(isDangerousCommand("time rm -rf /")).toBe(true);
    expect(isDangerousCommand("bash -c 'rm -rf /'")).toBe(true);
    expect(isDangerousCommand('sh -c "dd if=/dev/zero of=/dev/sda"')).toBe(true);
    expect(isDangerousCommand("zsh -lc 'echo hi; rm -rf /'")).toBe(true);
    expect(isDangerousCommand("env -i rm -rf /")).toBe(true);
    expect(isDangerousCommand("nice -n 10 rm -rf /")).toBe(true);
    expect(isDangerousCommand("/usr/bin/sudo rm -rf /")).toBe(true);
    expect(isDangerousCommand("bash -c $'rm -rf /'")).toBe(true);
    expect(isDangerousCommand("bash -c 'eval rm -rf /'")).toBe(true);
    expect(isDangerousCommand("eval 'reboot'")).toBe(true);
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

  it("flags firewall resets and database table drops", () => {
    expect(isDangerousCommand("iptables -F")).toBe(true);
    expect(isDangerousCommand("sudo nft flush ruleset")).toBe(true);
    expect(isDangerousCommand("ufw reset")).toBe(true);
    expect(isDangerousCommand("firewall-cmd --permanent --remove-service=ssh")).toBe(true);
    expect(isDangerousCommand("firewall-cmd --remove-port=22/tcp")).toBe(true);
    expect(isDangerousCommand("firewall-cmd --panic-on")).toBe(true);
    expect(isDangerousCommand("psql -c 'DROP TABLE users;'")).toBe(true);
    expect(isDangerousCommand("mysql -e 'DROP DATABASE app;'")).toBe(true);
    expect(isDangerousCommand("sqlite3 app.db 'drop table users;'")).toBe(true);
  });

  it("does not flag read-only firewall or database inspection", () => {
    expect(isDangerousCommand("iptables -L")).toBe(false);
    expect(isDangerousCommand("ufw status")).toBe(false);
    expect(isDangerousCommand("psql -c 'SELECT * FROM users;'")).toBe(false);
    expect(isDangerousCommand("sqlite3 app.db '.tables'")).toBe(false);
  });

  it("does not flag ordinary commands with similar substrings", () => {
    expect(isDangerousCommand("rm -f /tmp/single-file.log")).toBe(false);
    expect(isDangerousCommand("echo rm -rf / is dangerous")).toBe(false);
    expect(isDangerousCommand("echo 'foo; shutdown'")).toBe(false);
    expect(isDangerousCommand("echo 'a\\'; reboot")).toBe(true);
    expect(isDangerousCommand('git commit -m "fix; reboot"')).toBe(false);
    expect(isDangerousCommand("grep --recursive shutdown /var/log")).toBe(false);
    expect(isDangerousCommand("ls -la")).toBe(false);
    expect(isDangerousCommand("grep -r shutdown /var/log")).toBe(false);
    expect(isDangerousCommand("df -h")).toBe(false);
    expect(isDangerousCommand("")).toBe(false);
  });
});
