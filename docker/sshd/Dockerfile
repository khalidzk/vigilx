# VigilX 开发用 SSH 靶机（B 方案）：仅监听宿主 127.0.0.1:2222，密码为占位符，不存任何真实凭据。
# 用途：手工验证 App 的 SSH 连接 / 终端 / 监控；集成测试仍用进程内 russh 服务端（不依赖 Docker）。
FROM debian:12

ARG DEV_USER=vigilx
ARG DEV_PASSWORD=dev-only-placeholder
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-server procps iproute2 ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m -s /bin/bash "$DEV_USER" \
 && printf '%s:%s\n' "$DEV_USER" "$DEV_PASSWORD" | chpasswd \
 && mkdir -p /run/sshd /home/"$DEV_USER"/.ssh \
 && chown -R "$DEV_USER":"$DEV_USER" /home/"$DEV_USER"/.ssh

# 只允许密码 + 公钥；禁止 root；仅回环由 compose 的端口绑定保证
RUN sed -i 's/^#\?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config \
 && sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication yes/' /etc/ssh/sshd_config \
 && sed -i 's/^#\?PubkeyAuthentication .*/PubkeyAuthentication yes/' /etc/ssh/sshd_config

EXPOSE 22
HEALTHCHECK --interval=10s --timeout=3s --retries=6 CMD ssh -V >/dev/null 2>&1 && pgrep -x sshd >/dev/null
CMD ["/usr/sbin/sshd", "-D", "-e"]
