#!/bin/sh
# VigilX 主机事实采集脚本（SPEC-0006 §3.2）。
# 协议：每行 key=value；`# section` 段落注释；一次 SSH exec；只读、不写文件、不改系统。
# 缺工具/无权限 → degraded=<probe> 并继续；核心字段（kernel/arch/uptime/cpu_cores/mem_total）尽力保证。
LC_ALL=C
export LC_ALL
PATH="/usr/sbin:/usr/bin:/sbin:/bin:$PATH"

emit() { printf '%s=%s\n' "$1" "$2"; }
have() { command -v "$1" >/dev/null 2>&1; }
is_uint() { case "$1" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }
join_lines() { tr '\n' ',' | sed 's/,$//'; }

# ---- identity ----
echo "# identity"
os_id="unknown"; os_version="unknown"; os_pretty="unknown"
if [ -r /etc/os-release ]; then
  os_id="$(. /etc/os-release 2>/dev/null; printf '%s' "${ID:-unknown}")"
  os_version="$(. /etc/os-release 2>/dev/null; printf '%s' "${VERSION_ID:-unknown}")"
  os_pretty="$(. /etc/os-release 2>/dev/null; printf '%s' "${PRETTY_NAME:-unknown}")"
else
  emit degraded os_release
fi
emit os_id "${os_id:-unknown}"
emit os_version "${os_version:-unknown}"
emit os_pretty "${os_pretty:-unknown}"
kernel="$(uname -r 2>/dev/null)"
emit kernel "${kernel:-unknown}"
arch="$(uname -m 2>/dev/null)"
emit arch "${arch:-unknown}"
if [ -r /proc/uptime ]; then
  uptime_value="$(cut -d. -f1 /proc/uptime 2>/dev/null)"
  is_uint "$uptime_value" && emit uptime "$uptime_value"
fi
virt="unknown"
if [ -f /.dockerenv ]; then
  virt="docker"
elif have systemd-detect-virt; then
  virt="$(systemd-detect-virt 2>/dev/null)"
  [ -z "$virt" ] && virt="unknown"
elif grep -qa 'container=lxc' /proc/1/environ 2>/dev/null; then
  virt="lxc"
fi
emit virt "$virt"

# ---- resources ----
echo "# resources"
cpu_model=""
if [ -r /proc/cpuinfo ]; then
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
if [ -r /proc/meminfo ]; then
  mem_kb="$(awk '/^MemTotal:/{print $2; exit}' /proc/meminfo 2>/dev/null)"
  if is_uint "$mem_kb"; then
    emit mem_total "$((mem_kb * 1024))"
  fi
fi
if have df; then
  mounts="$(df -P 2>/dev/null | awk 'NR>1 {print $6}' | sort -u | join_lines)"
  emit mounts "$mounts"
else
  emit degraded mounts
fi

# ---- init / pkg ----
echo "# init / pkg"
init="unknown"
if [ -d /run/systemd/system ]; then
  init="systemd"
elif [ -r /proc/1/comm ]; then
  pid1="$(cat /proc/1/comm 2>/dev/null)"
  case "$pid1" in
    systemd) init="systemd" ;;
    openrc*|init)
      if have openrc; then init="openrc"; elif [ -d /etc/init.d ]; then init="sysv"; fi ;;
  esac
fi
emit init "$init"
pkg="unknown"
for candidate in apt-get dnf yum apk pacman; do
  if have "$candidate"; then
    case "$candidate" in
      apt-get) pkg="apt" ;;
      *) pkg="$candidate" ;;
    esac
    break
  fi
done
emit pkg "$pkg"

# ---- runtimes ----
echo "# runtimes"
runtime_version() {
  name="$1"
  version="-"
  case "$name" in
    docker) have docker && version="$(docker --version 2>/dev/null | awk '{print $3}' | tr -d ',')" ;;
    podman) have podman && version="$(podman --version 2>/dev/null | awk '{print $3}')" ;;
    nginx) have nginx && version="$(nginx -v 2>&1 | cut -d/ -f2)" ;;
    node) have node && version="$(node --version 2>/dev/null)" ;;
    java) have java && version="$(java -version 2>&1 | awk -F'"' 'NR==1{print $2}')" ;;
  esac
  emit "runtime:$name" "${version:--}"
}
runtime_version docker
runtime_version podman
runtime_version nginx
runtime_version node
runtime_version java

# ---- network ----
echo "# network"
ports_output=""
ports_tool=""
if have ss; then
  ports_output="$(ss -H -lntup 2>/dev/null)" || ports_output=""
  [ -n "$ports_output" ] && ports_tool="ss"
fi
if [ -z "$ports_output" ] && have netstat; then
  ports_output="$(netstat -lntup 2>/dev/null)" || ports_output=""
  [ -n "$ports_output" ] && ports_tool="netstat"
fi
if [ -n "$ports_tool" ]; then
  case "$ports_tool" in
    ss)
      printf '%s\n' "$ports_output" | awk '{
        n = split($5, addr, ":")
        port = addr[n]
        # 进程列位置随 ss 版本/地址族漂移：按 users:((" 签名定位，取不到如实 unknown。
        name = "unknown"
        for (i = 6; i <= NF; i++) {
          if ($i ~ /^users:\(\("/) {
            name = $i
            sub(/^users:\(\("/, "", name)
            sub(/".*/, "", name)
            break
          }
        }
        if (port ~ /^[0-9]+$/) printf "ports:%s=%s\n", port, name
      }' | sort -u
      ;;
    netstat)
      printf '%s\n' "$ports_output" | awk 'NR > 2 {
        n = split($4, addr, ":")
        port = addr[n]
        # UDP 行无 State 列，PID/Program 位置漂移：用最后字段 + pid/ 签名校验（同监控脚本）。
        name = $NF
        if (name ~ /^[0-9]+\//) sub(/^[0-9]+\//, "", name)
        else name = "unknown"
        if (port ~ /^[0-9]+$/) printf "ports:%s=%s\n", port, name
      }' | sort -u
      ;;
  esac
else
  emit degraded network
fi
addresses=""
if have hostname && hostname -I >/dev/null 2>&1; then
  addresses="$(hostname -I 2>/dev/null | tr ' ' '\n' | sed '/^$/d' | join_lines)"
elif have ip; then
  addresses="$(ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | join_lines)"
fi
if [ -n "$addresses" ]; then
  emit addresses "$addresses"
else
  emit degraded addresses
fi

# ---- services / cron / users ----
echo "# services / cron / users"
if have systemctl && [ -d /run/systemd/system ]; then
  failed="$(systemctl list-units --state=failed --no-legend --plain 2>/dev/null | awk '{print $1}' | join_lines)"
  emit failed_units "$failed"
  risky="$(systemctl list-unit-files --state=enabled --no-legend --plain 2>/dev/null | awk '{print $1}' | grep -E '^(telnet|rsh|rlogin|vsftpd|proftpd|smbd|nfs-server|rpcbind|redis|redis-server|mongod|mysqld|mariadb|postgresql)([.@-].*)?\.?(service|socket)?$' | join_lines)"
  emit risky_units "$risky"
else
  emit failed_units ""
  emit degraded services
  emit degraded risky
fi
cron_readable=0
cron_total=0
for cron_file in /etc/crontab /etc/cron.d/*; do
  if [ -r "$cron_file" ]; then
    cron_readable=1
    count="$(grep -c -v -E '^[[:space:]]*(#|$)' "$cron_file" 2>/dev/null)"
    is_uint "$count" && cron_total=$((cron_total + count))
  fi
done
if [ "$cron_readable" -eq 1 ]; then
  emit cron_count "$cron_total"
else
  emit degraded cron
fi
if [ -r /etc/passwd ]; then
  users="$(awk -F: '$7 !~ /(nologin|false)$/ {print $1}' /etc/passwd 2>/dev/null | join_lines)"
  emit users "$users"
else
  emit degraded users
fi
