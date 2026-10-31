#!/usr/bin/env bash
# Hardens the Coolify host (Debian/Ubuntu). Run as root on the server:  sudo bash harden-server.sh
#
# - fail2ban: bans an IP for 1 h after 5 failed SSH logins in 10 min (repeat offenders for a week)
# - SSH: keys only (no passwords); root keeps key login because Coolify manages this host over SSH as root
# - ufw firewall: only SSH in, plus the ports in OPEN_PORTS (the apps are reached through Cloudflare tunnels)
# - automatic security updates
#
# Before running: make sure your SSH key login works, or you can lock yourself out.
# Optional: OPEN_PORTS="80 443 8000" bash harden-server.sh   (if something is reached directly, not via a tunnel)
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Run as root (sudo)."; exit 1; }
SSH_PORT="$(sshd -T 2>/dev/null | awk '/^port /{print $2; exit}')"; SSH_PORT="${SSH_PORT:-22}"
OPEN_PORTS="${OPEN_PORTS:-}"

if ! grep -qE '^(ssh-|ecdsa-)' /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys 2>/dev/null; then
  echo "No authorized SSH keys found: refusing to disable password logins."; exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q fail2ban ufw unattended-upgrades

# --- fail2ban ---
cat > /etc/fail2ban/jail.d/hardening.local <<JAIL
[DEFAULT]
bantime  = 1h
findtime = 10m
maxretry = 5
backend  = systemd
# Never ban private networks (Coolify reaches this host over SSH from its own container).
ignoreip = 127.0.0.1/8 ::1 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16

[sshd]
enabled = true
port    = ${SSH_PORT}

[recidive]
enabled  = true
bantime  = 1w
findtime = 1d
maxretry = 3
JAIL
systemctl enable --now fail2ban
systemctl restart fail2ban

# --- SSH: keys only ---
cat > /etc/ssh/sshd_config.d/10-hardening.conf <<SSHD
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
MaxAuthTries 3
X11Forwarding no
SSHD
sshd -t
systemctl reload ssh 2>/dev/null || systemctl reload sshd

# --- firewall ---
ufw --force reset >/dev/null
ufw default deny incoming
ufw default allow outgoing
ufw limit "${SSH_PORT}/tcp" comment 'SSH (rate limited)'
for p in $OPEN_PORTS; do ufw allow "${p}/tcp"; done
ufw --force enable
# Note: ports published by Docker containers bypass ufw. The Roster compose publishes none (Cloudflare tunnel only).

# --- automatic security updates ---
dpkg-reconfigure -f noninteractive unattended-upgrades

echo
echo "Done. Check with:  fail2ban-client status sshd   ·   ufw status verbose"
