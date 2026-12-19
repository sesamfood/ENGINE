#!/usr/bin/env bash
# Builds a ready-to-flash screen player image for the Radxa ROCK 3C from Armbian.
# Usage: scripts/screens/build-rock3c-image.sh https://<app> [work dir]
# Needs Docker (a privileged container does the loop mounts) and arm64 emulation
# through binfmt (qemu-user-static). Write the result to the eMMC module or a
# microSD card with balenaEtcher. The box boots into <app>/screen and shows a
# pairing code that stays the same until the card is reflashed. To point a box
# elsewhere, edit screen-url.txt on its FAT partition.
# Wi-Fi is set in screen-wifi.txt on the same partition. To build it in, set
# SCREEN_WIFI_FILE to a file with SSID=... and PASSWORD=... lines.
# For a test box, set SCREEN_SSH_KEY to a public key file: root can then log in
# over SSH with that key only. Leave it unset for boxes going to stores.
set -euo pipefail

app="${1:?Usage: $0 https://<app> [work dir]}"
work="$(realpath -m "${2:-$HOME/screen-player-image}")"
mkdir -p "$work/base"
base="$work/base/armbian.img.xz"
if [ ! -f "$base" ]; then
  curl -fsSL -o "$base" https://dl.armbian.com/rock-3c/Trixie_current_minimal
  curl -fsSL -o "$base.sha" https://dl.armbian.com/rock-3c/Trixie_current_minimal.sha
fi
[ "$(cut -d' ' -f1 "$base.sha")" = "$(sha256sum "$base" | cut -d' ' -f1)" ] || { echo "Checksum mismatch: $base" >&2; exit 1; }

wifi=()
[ -n "${SCREEN_WIFI_FILE:-}" ] && wifi=(-v "$(realpath "$SCREEN_WIFI_FILE"):/wifi.txt:ro")
[ -n "${SCREEN_SSH_KEY:-}" ] && wifi+=(-v "$(realpath "$SCREEN_SSH_KEY"):/ssh.pub:ro")
docker run --rm --privileged -v /dev:/dev -v "$work:/work" "${wifi[@]}" \
  -e URL="${app%/}/screen" -e OWNER="$(id -u):$(id -g)" debian:trixie bash -euo pipefail -c '
apt-get update -qq && apt-get install -y -qq xz-utils parted gdisk e2fsprogs >/dev/null
img=/work/screen-player-rock3c.img
xz -dc /work/base/armbian.img.xz > "$img"
# Room for Chromium. Armbian grows the partition to fill the card on first boot.
truncate -s +1536M "$img"
sgdisk -e "$img" >/dev/null
parted -s "$img" resizepart 2 100%
loop=$(losetup -P -f --show "$img")
trap "umount -R /mnt/root 2>/dev/null || true; losetup -d $loop" EXIT
sleep 1
e2fsck -fy "${loop}p2" >/dev/null || true
resize2fs "${loop}p2" >/dev/null
mkdir -p /mnt/root
mount "${loop}p2" /mnt/root
mount "${loop}p1" /mnt/root/boot
for fs in proc sys dev dev/pts; do mount --bind /$fs /mnt/root/$fs; done
# resolv.conf may link to a resolver that is not running in the chroot.
mv /mnt/root/etc/resolv.conf /mnt/root/etc/resolv.conf.image
cp /etc/resolv.conf /mnt/root/etc/resolv.conf

printf "%s\n" "$URL" > /mnt/root/boot/screen-url.txt
if [ -f /wifi.txt ]; then
  cp /wifi.txt /mnt/root/boot/screen-wifi.txt
else
  printf "# Fill in to use Wi-Fi instead of a network cable.\nSSID=\nPASSWORD=\n" > /mnt/root/boot/screen-wifi.txt
fi
rm -f /mnt/root/root/ssh.pub
[ -f /ssh.pub ] && cp /ssh.pub /mnt/root/root/ssh.pub
# Danish Wi-Fi rules allow channels 12 and 13.
grep -q "^extraargs=" /mnt/root/boot/armbianEnv.txt \
  && sed -i "s/^extraargs=/extraargs=cfg80211.ieee80211_regdom=DK /" /mnt/root/boot/armbianEnv.txt \
  || echo "extraargs=cfg80211.ieee80211_regdom=DK" >> /mnt/root/boot/armbianEnv.txt

chroot /mnt/root /bin/bash -euo pipefail <<"CHROOT"
export DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
printf "#!/bin/sh\nexit 101\n" > /usr/sbin/policy-rc.d && chmod 755 /usr/sbin/policy-rc.d
apt-get update -qq
apt-get install -y -qq --no-install-recommends cage wlr-randr curl chromium libgl1-mesa-dri fonts-dejavu-core >/dev/null
apt-get clean
rm -f /usr/sbin/policy-rc.d

# No console login: skip the Armbian first-login wizard and lock every password.
rm -f /root/.not_logged_in_yet
passwd -l root >/dev/null
useradd -m -s /usr/sbin/nologin -G video,render,input player
# Armbian logs root in on the console and serial port without a password.
rm -f /etc/systemd/system/getty@.service.d/override.conf /etc/systemd/system/serial-getty@.service.d/override.conf
if [ -f /root/ssh.pub ]; then
  install -d -m 700 /root/.ssh
  mv /root/ssh.pub /root/.ssh/authorized_keys
  chmod 600 /root/.ssh/authorized_keys
  printf "PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n" > /etc/ssh/sshd_config.d/screen-player.conf
  systemctl enable ssh >/dev/null 2>&1
else
  rm -rf /root/.ssh /etc/ssh/sshd_config.d/screen-player.conf
  systemctl disable ssh >/dev/null 2>&1 || true
fi
echo screen-player > /etc/hostname
ln -sf /usr/share/zoneinfo/Europe/Copenhagen /etc/localtime

cat > /etc/pam.d/screen-player <<"PAM"
auth     required pam_unix.so nodelay
account  required pam_unix.so
session  required pam_unix.so
session  required pam_systemd.so
PAM

# The start address lives on the FAT partition, so any computer can change it.
# The box makes its own key on first start and passes it to the page, which
# the session adds the screen name and modes to. The server
# keeps the code and screen of the box under that key, so only a reflash resets it.
cat > /usr/local/bin/screen-player <<"LAUNCH"
#!/bin/sh
umask 077
key="$STATE_DIRECTORY/device-key"
if [ ! -s "$key" ]; then
  od -An -N32 -tx1 /dev/urandom | tr -d " \n" > "$key.new" && mv "$key.new" "$key"
fi
url="$(tr -d "\r\n" < /boot/screen-url.txt)"
exec /usr/bin/cage -- /usr/local/bin/screen-player-session "$url?device=$(cat "$key")"
LAUNCH
# Runs inside cage. Starts at 1080p: the board cannot draw 4K smoothly, and pages
# lay out the same on every screen. Then follows the resolution chosen for the
# screen, which the player page puts in its title ("Skærm · 1280x720"). The title
# is read through the Chromium debugging port, which only listens on the box itself.
# Chromium only opens that port with its own profile folder.
cat > /usr/local/bin/screen-player-session <<"SESSION"
#!/bin/sh
output="$(wlr-randr | awk "NR == 1 { print \$1 }")"
# The name and modes of the screen, so the app can recommend a resolution.
make="$(wlr-randr | sed -n "s/^ *Make: //p" | head -n 1)"
model="$(wlr-randr | sed -n "s/^ *Model: //p" | head -n 1)"
name="$(printf "%s %s" "$make" "$model" | tr -cd "A-Za-z0-9 ._-" | sed "s/ /%20/g")"
modes="$(wlr-randr | grep -o "[0-9]\{3,4\}x[0-9]\{3,4\} px" | cut -d " " -f 1 | sort -u | paste -sd , -)"
set_mode() {
  wlr-randr --output "$output" --mode "$1@60" 2>/dev/null || wlr-randr --output "$output" --mode "$1" 2>/dev/null || true
}
set_mode 1920x1080
(
  current=1920x1080
  # $$ is Chromium once the line below runs, so this stops with it.
  while sleep 5 && kill -0 $$ 2>/dev/null; do
    mode="$(curl -fs http://127.0.0.1:9222/json/list | grep "\"title\"" | grep -o "[0-9]\{3,4\}x[0-9]\{3,4\}" | head -n 1)"
    if [ -n "$mode" ] && [ "$mode" != "$current" ]; then
      set_mode "$mode"
      current="$mode"
    fi
  done
) &
exec /usr/bin/chromium --kiosk --noerrdialogs --disable-infobars --no-first-run \
  --disable-session-crashed-bubble --password-store=basic --autoplay-policy=no-user-gesture-required \
  --check-for-update-interval=31536000 --ozone-platform=wayland \
  --user-data-dir="$HOME/.config/screen-player" --remote-debugging-port=9222 "$1&display=$name&modes=$modes"
SESSION
chmod 755 /usr/local/bin/screen-player /usr/local/bin/screen-player-session
# Chromium offers to translate the Danish pages; --disable-features=Translate does not stop it.
mkdir -p /etc/chromium/policies/managed
echo "{\"TranslateEnabled\": false}" > /etc/chromium/policies/managed/screen-player.json

cat > /etc/systemd/system/screen-player.service <<"UNIT"
[Unit]
Description=Screen player
After=systemd-user-sessions.service network-online.target
Wants=network-online.target
Conflicts=getty@tty1.service

[Service]
User=player
StateDirectory=screen-player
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
StandardOutput=journal
StandardError=journal
# Started right at boot, Chromium sometimes never shows its first frame and the
# screen stays white. Waiting a little avoids it.
ExecStartPre=/bin/sleep 15
ExecStart=/usr/local/bin/screen-player
Restart=always
RestartSec=5

[Install]
WantedBy=graphical.target
UNIT

# A nightly reboot clears memory leaks.
echo "30 4 * * * root /sbin/reboot" > /etc/cron.d/screen-player-reboot

# Two minutes after boot and every five minutes after, write the player status and log to the FAT
# partition, so a box with no login can be diagnosed by reading the card.
cat > /etc/systemd/system/screen-player-log.service <<"UNIT"
[Unit]
Description=Write screen player log to the boot partition

[Service]
Type=oneshot
ExecStart=/bin/sh -c "{ date; systemctl status screen-player --no-pager -l; ip -br addr; free -m; ps -eo pid,rss,etime,args --sort=-rss | head -n 15; journalctl -b --no-pager -n 400; } > /boot/screen-player-log.txt 2>&1"
UNIT
cat > /etc/systemd/system/screen-player-log.timer <<"UNIT"
[Unit]
Description=Write screen player log after boot

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
UNIT
systemctl enable screen-player-log.timer >/dev/null
systemctl disable getty@tty1.service >/dev/null 2>&1 || true
systemctl set-default graphical.target >/dev/null
systemctl enable screen-player.service >/dev/null

# Joins the Wi-Fi in /boot/screen-wifi.txt on each boot.
cat > /usr/local/bin/screen-wifi <<"WIFI"
#!/bin/sh
conf=/etc/netplan/90-screen-wifi.yaml
# Reads KEY=value from the file and escapes it for a double-quoted YAML string.
value() {
  tr -d "\r" < /boot/screen-wifi.txt 2>/dev/null | sed -n "s/^$1=//p" | head -n 1 |
    sed -e "s/\\\\/\\\\\\\\/g" -e "s/\"/\\\\\"/g"
}
ssid="$(value SSID)"
password="$(value PASSWORD)"
umask 077
new="$(mktemp)"
if [ -n "$ssid" ]; then
  {
    echo "network:"
    echo "  version: 2"
    echo "  wifis:"
    echo "    wlan0:"
    echo "      dhcp4: true"
    echo "      optional: true"
    echo "      access-points:"
    echo "        \"$ssid\":"
    if [ -n "$password" ]; then echo "          password: \"$password\""; else echo "          {}"; fi
  } > "$new"
  if cmp -s "$new" "$conf"; then rm -f "$new"; exit 0; fi
  mv "$new" "$conf"
else
  rm -f "$new"
  [ -e "$conf" ] || exit 0
  rm -f "$conf"
fi
netplan apply
WIFI
chmod 755 /usr/local/bin/screen-wifi
cat > /etc/systemd/system/screen-wifi.service <<"UNIT"
[Unit]
Description=Join the Wi-Fi in screen-wifi.txt
After=systemd-networkd.service local-fs.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/screen-wifi

[Install]
WantedBy=multi-user.target
UNIT
systemctl enable screen-wifi.service >/dev/null
CHROOT

mv -f /mnt/root/etc/resolv.conf.image /mnt/root/etc/resolv.conf
df -h /mnt/root | tail -1
umount -R /mnt/root
e2fsck -fy "${loop}p2" >/dev/null || true
losetup -d "$loop"
trap - EXIT
xz -T0 -6 -f "$img"
chown "$OWNER" "$img.xz"
'
echo "Image: $work/screen-player-rock3c.img.xz"
