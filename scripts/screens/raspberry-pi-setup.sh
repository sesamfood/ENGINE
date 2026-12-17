#!/usr/bin/env bash
# Turns a Raspberry Pi running Raspberry Pi OS Lite (Bookworm) into a screen player.
# Usage: sudo ./raspberry-pi-setup.sh "https://<app>/screen/<token>"
# Copy the link from Administration > Skærme. Run it again to change the link.
set -euo pipefail

url="${1:?Usage: sudo $0 <screen link>}"
user="${SUDO_USER:-pi}"

apt-get update
apt-get install -y --no-install-recommends cage
apt-get install -y --no-install-recommends chromium || apt-get install -y --no-install-recommends chromium-browser
browser="$(command -v chromium || command -v chromium-browser)"
usermod -aG video,render,input "$user"

cat > /etc/pam.d/screen-player <<'EOF'
auth     required pam_unix.so nodelay
account  required pam_unix.so
session  required pam_unix.so
session  required pam_systemd.so
EOF

cat > /etc/systemd/system/screen-player.service <<EOF
[Unit]
Description=Screen player
After=systemd-user-sessions.service network-online.target
Wants=network-online.target
Conflicts=getty@tty1.service

[Service]
User=$user
PAMName=screen-player
TTYPath=/dev/tty1
TTYReset=yes
TTYVHangup=yes
TTYVTDisallocate=yes
StandardInput=tty-fail
UtmpIdentifier=tty1
UtmpMode=user
# Cage runs one full-screen app with no desktop. Chromium restarts if it exits.
ExecStart=/usr/bin/cage -- $browser --kiosk --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble --autoplay-policy=no-user-gesture-required --check-for-update-interval=31536000 --ozone-platform=wayland "$url"
Restart=always
RestartSec=5

[Install]
WantedBy=graphical.target
EOF

# Keep the console from blanking before the player starts.
if ! grep -q consoleblank=0 /boot/firmware/cmdline.txt; then
  sed -i 's/$/ consoleblank=0/' /boot/firmware/cmdline.txt
fi

# A nightly reboot clears memory leaks on the 1 GB boards.
echo "30 4 * * * root /sbin/reboot" > /etc/cron.d/screen-player-reboot

systemctl set-default graphical.target
systemctl disable getty@tty1.service
systemctl daemon-reload
systemctl enable screen-player.service
echo "Done. Restart with: sudo reboot"
