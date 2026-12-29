#!/usr/bin/env node
// 端口→进程名提取回归（评审 2026-12-29）：ss 进程列位置漂移 / netstat UDP 无 State 列。
// 用真实工具输出样本驱动 collect.sh 的 awk 提取段（同源抽取，不复制逻辑）；
// 修复前 ss 会把 Peer 地址当进程名喂给 AI。CI monitor-script job 在 Linux 上执行。
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const script = readFileSync(path.join(repositoryRoot, "src-tauri/resources/facts/collect.sh"), "utf8");

export function extractProgram(tool) {
  const marker = `    ${tool})\n`;
  const start = script.indexOf(marker);
  if (start < 0) throw new Error(`collect.sh 缺少 ${tool} 分支`);
  const rest = script.slice(start + marker.length);
  const awkStart = rest.indexOf("awk '");
  if (awkStart < 0) throw new Error(`${tool} 分支必须用 awk 提取`);
  const bodyStart = awkStart + "awk '".length;
  const awkEnd = rest.indexOf("' | sort -u", bodyStart);
  if (awkEnd < 0) throw new Error(`${tool} awk 程序必须以 ' | sort -u 结束`);
  return rest.slice(bodyStart, awkEnd);
}

export function runAwk(program, input) {
  return execFileSync("sh", ["-c", `printf '%s\\n' "$INPUT" | awk '${program}' | sort -u`], {
    env: { ...process.env, INPUT: input },
    encoding: "utf8",
  });
}

// 真实 ss -H -lntup 输出（alpine 3.20 / iproute2，2026-12-29 容器录制）：
// 第 6 列是 Peer 地址，进程在第 7 列；非 root 时无 users:(( 段。
export const SS_SAMPLE = [
  'tcp LISTEN 0      1      *:2222 *:* users:(("nc",pid=13,fd=3))',
  "tcp LISTEN 0      128    0.0.0.0:22 0.0.0.0:*",
  'udp UNCONN 0      0      0.0.0.0:68 0.0.0.0:* users:(("dhcpcd",pid=99,fd=5))',
].join("\n");

// 真实 netstat -lntup 输出（busybox netstat）：TCP 有 State 列，UDP 无 State 列。
export const NETSTAT_SAMPLE = [
  "Active Internet connections (only servers)",
  "Proto Recv-Q Send-Q Local Address           Foreign Address         State       PID/Program name",
  "tcp        0      0 :::2222                 :::*                    LISTEN      13/nc",
  "udp        0      0 0.0.0.0:68              0.0.0.0:*                           99/dhcpcd",
].join("\n");

export function verify() {
  const violations = [];
  const ss = runAwk(extractProgram("ss"), SS_SAMPLE);
  if (!ss.includes("ports:2222=nc")) violations.push(`ss 必须按签名取进程名：${ss}`);
  if (!ss.includes("ports:22=unknown")) violations.push(`ss 无进程信息必须如实 unknown：${ss}`);
  if (!ss.includes("ports:68=dhcpcd")) violations.push(`ss UDP 行同样按签名提取：${ss}`);
  if (ss.includes("0.0.0.0:*") || ss.includes("*:*")) violations.push(`ss Peer 地址绝不能被当成进程名：${ss}`);

  const netstat = runAwk(extractProgram("netstat"), NETSTAT_SAMPLE);
  if (!netstat.includes("ports:2222=nc")) violations.push(`netstat TCP 进程名：${netstat}`);
  if (!netstat.includes("ports:68=dhcpcd")) violations.push(`netstat UDP 无 State 列也必须取到进程名：${netstat}`);
  return violations;
}

function main() {
  const violations = verify();
  if (violations.length > 0) {
    console.error("facts ports extraction check failed:");
    for (const violation of violations) console.error(`- ${violation}`);
    return 1;
  }
  console.log("facts ports extraction check passed (ss signature + netstat last-field)");
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
