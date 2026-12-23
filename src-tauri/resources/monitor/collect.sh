#!/bin/sh
# VigilX 零 Agent 监控采集脚本。
# 协议：docs/testing.md §12 —— 每行 key=value；`# section` 为段落注释；无 ANSI；UTF-8。
# 约束：一次 SSH exec 完成全部探测；兼容 Debian / Ubuntu / Alpine / BusyBox / CentOS；
#       缺工具或无权限时输出 degraded=<probe> 并继续，绝不中断；不写文件、不改系统。
LC_ALL=C
export LC_ALL
PATH="/usr/sbin:/usr/bin:/sbin:/bin:$PATH"

emit() { printf '%s=%s\n' "$1" "$2"; }
have() { command -v "$1" >/dev/null 2>&1; }
is_uint() { case "$1" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }

# ---- system ----
echo "# system"
if [ -r /proc/uptime ]; then
  uptime_value="$(cut -d. -f1 /proc/uptime 2>/dev/null)"
  is_uint "$uptime_value" && emit uptime "$uptime_value"
fi
if [ -r /proc/stat ]; then
  boot_value="$(awk '/^btime /{print $2; exit}' /proc/stat 2>/dev/null)"
  is_uint "$boot_value" && emit boot "$boot_value"
fi

# ---- cpu ----
echo "# cpu"
cpu_model=""
if [ -r /proc/cpuinfo ]; then
  # 字段名与冒号之间可能是空格或 TAB（WSL2 内核为 TAB），不能用固定分隔符。
  cpu_model="$(awk '/^model name[ \t]*:/ { sub(/^[^:]*:[ \t]*/, ""); print; exit }' /proc/cpuinfo 2>/dev/null)"
  if [ -z "$cpu_model" ]; then
    cpu_model="$(awk '/^(Hardware|Processor)[ \t]*:/ { sub(/^[^:]*:[ \t]*/, ""); print; exit }' /proc/cpuinfo 2>/dev/null)"
  fi
fi
emit cpu_model "${cpu_model:-unknown}"
cores="$(grep -c '^processor' /proc/cpuinfo 2>/dev/null)"
if ! is_uint "$cores" || [ "$cores" -eq 0 ]; then
  cores="$(nproc 2>/dev/null)"
fi
if is_uint "$cores" && [ "$cores" -gt 0 ]; then
  emit cpu_cores "$cores"
fi

# ---- memory ----
echo "# memory"
if [ -r /proc/meminfo ]; then
  # 必须用 %.0f：busybox awk / mawk 的 %d 是 32 位，内存与磁盘字节数会溢出或被截断。
  awk '
    /^MemTotal:/     { total = $2 }
    /^MemAvailable:/ { avail = $2 }
    /^MemFree:/      { free = $2 }
    /^Buffers:/      { buffers = $2 }
    /^Cached:/       { cached = $2 }
    END {
      if (total > 0) {
        printf "mem_total=%.0f\n", total * 1024
        if (avail > 0) used = total - avail
        else used = total - free - buffers - cached
        if (used < 0) used = 0
        printf "mem_used=%.0f\n", used * 1024
      }
    }
  ' /proc/meminfo 2>/dev/null
fi

# ---- load ----
echo "# load"
if [ -r /proc/loadavg ]; then
  emit load1 "$(cut -d' ' -f1 /proc/loadavg 2>/dev/null)"
fi

# ---- disks ----
echo "# disks"
if have df; then
  df_output="$(df -k -P 2>/dev/null || df -k 2>/dev/null)"
  if [ -n "$df_output" ]; then
    printf '%s\n' "$df_output" | awk 'NR > 1 {
      fs = $1; blocks = $2; used = $3
      mount = $0
      sub(/^[^ ]+ +[^ ]+ +[^ ]+ +[^ ]+ +[^ ]+ /, "", mount)
      if (fs ~ /^(tmpfs|devtmpfs|udev|shm|none|squashfs)$/) next
      if (mount ~ /^\/(proc|sys|dev)(\/|$)/) next
      if (blocks !~ /^[0-9]+$/ || used !~ /^[0-9]+$/) next
      printf "df:%s=%.0f,%.0f\n", mount, blocks * 1024, used * 1024
    }'
  else
    emit degraded disks
  fi
else
  emit degraded disks
fi

# ---- network ----
echo "# network"
if [ -d /sys/class/net ]; then
  for iface_dir in /sys/class/net/*; do
    [ -r "$iface_dir/statistics/rx_bytes" ] || continue
    iface="${iface_dir##*/}"
    [ "$iface" = "lo" ] && continue
    rx="$(cat "$iface_dir/statistics/rx_bytes" 2>/dev/null)"
    tx="$(cat "$iface_dir/statistics/tx_bytes" 2>/dev/null)"
    if is_uint "$rx" && is_uint "$tx"; then
      emit "net:$iface" "$rx,$tx"
    fi
  done
else
  emit degraded network
fi

# ---- ports ----
echo "# ports"
ports_tool=""
ports_output=""
if have ss; then
  ports_output="$(ss -H -lntup 2>/dev/null)" || ports_output=""
  [ -n "$ports_output" ] && ports_tool="ss"
fi
if [ -z "$ports_output" ] && have netstat; then
  ports_output="$(netstat -lntup 2>/dev/null)" || ports_output=""
  [ -n "$ports_output" ] && ports_tool="netstat"
fi
case "$ports_tool" in
  ss)
    printf '%s\n' "$ports_output" | awk '{
      n = split($5, addr, ":")
      port = addr[n]
      name = $6
      sub(/^users:\(\("/, "", name)
      sub(/",pid=.*/, "", name)
      if (name == "" || name == "*" || name == "-") name = "unknown"
      if (port ~ /^[0-9]+$/) printf "ports:%s=%s\n", port, name
    }' | sort -u
    ;;
  netstat)
    printf '%s\n' "$ports_output" | awk 'NR > 2 {
      port = $4
      sub(/.*:/, "", port)
      name = $NF
      if (name ~ /^[0-9]+\//) sub(/^[0-9]+\//, "", name)
      else name = "unknown"
      if (port ~ /^[0-9]+$/) printf "ports:%s=%s\n", port, name
    }' | sort -u
    ;;
  *)
    emit degraded ports
    ;;
esac

# ---- services ----
echo "# services"
if have systemctl && systemctl show --property=Version >/dev/null 2>&1; then
  systemctl list-units --state=failed --no-legend --plain --no-pager 2>/dev/null \
    | awk 'NF { printf "svc_failed:%s=failed\n", $1 }'
else
  emit degraded services
fi

# ---- processes ----
echo "# processes"
if ps -eo pid=,pcpu=,pmem=,comm= >/dev/null 2>&1; then
  ps -eo pid=,pcpu=,pmem=,comm= --sort=-pcpu 2>/dev/null | head -n 5 | awk '{
    pid = $1; cpu = $2; mem = $3
    $1 = $2 = $3 = ""
    sub(/^[ \t]+/, "")
    cmd = $0
    gsub(/,/, " ", cmd)
    if (pid ~ /^[0-9]+$/) printf "proc_top:%s=%s,%s,%s\n", pid, cpu, mem, substr(cmd, 1, 80)
  }'
else
  emit degraded processes
fi
