#!/usr/bin/env bash
# Turns a Debian-based player box (such as a Radxa ROCK 3C) into a screen player.
# Usage, from the user that should run the player: sudo ./kiosk-setup.sh https://<app>
# The box opens <app>/screen, which shows a code until it is attached to a screen
# under Administration > Skærme > Forbind enhed. It remembers the screen after that.
# Ready-to-flash images for the ROCK 3C come from github.com/sesamfood/screen-player.
set -euo pipefail

app="${1:?Usage: sudo $0 https://<app>}"
url="${app%/}/screen"
user="${SUDO_USER:?Run this with sudo from the user that should run the player}"

apt-get update
apt-get install -y --no-install-recommends cage
apt-get install -y --no-install-recommends chromium || apt-get install -y --no-install-recommends chromium-browser
browser="$(command -v chromium || command -v chromium-browser)"
usermod -aG video,render,input "$user"

cat > /etc/pam.d/screen-player <<'PAM'
auth     required pam_unix.so nodelay
account  required pam_unix.so
session  required pam_unix.so
session  required pam_systemd.so
PAM

cat > /etc/systemd/system/screen-player.service <<UNIT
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
# Cage refuses to start without a keyboard or mouse unless told otherwise.
Environment=WLR_LIBINPUT_NO_DEVICES=1
# Cage runs one full-screen app with no desktop. Chromium restarts if it exits.
ExecStart=/usr/bin/cage -- $browser --kiosk --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble --autoplay-policy=no-user-gesture-required --check-for-update-interval=31536000 --ozone-platform=wayland "$url"
Restart=always
RestartSec=5

[Install]
WantedBy=graphical.target
UNIT

# A nightly reboot clears memory leaks.
echo "30 4 * * * root /sbin/reboot" > /etc/cron.d/screen-player-reboot

# The player replaces any desktop login screen.
systemctl disable display-manager.service 2>/dev/null || true
systemctl set-default graphical.target
systemctl disable getty@tty1.service
systemctl daemon-reload
systemctl enable screen-player.service
echo "Done. Restart with: sudo reboot"
