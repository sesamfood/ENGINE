// Builds the cloud-init files Raspberry Pi OS (Trixie or newer) reads from the
// SD card's boot partition on first boot. They create the user, join the
// network and install the screen player, so no keyboard is needed.

export type SdCardOptions = {
  link: string;
  setupScript: string;
  hostname: string;
  timezone: string;
  wifi: { ssid: string; password: string } | null;
  sshKey: string;
};

// JSON strings are valid double-quoted YAML strings.
const q = (value: string) => JSON.stringify(value);

function base64(text: string) {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function screenHostname(name: string) {
  const slug = name
    .toLowerCase()
    .replaceAll("æ", "ae")
    .replaceAll("ø", "oe")
    .replaceAll("å", "aa")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `skaerm-${slug}`.slice(0, 63).replace(/-+$/, "");
}

export function sdCardFiles(options: SdCardOptions) {
  const sshKey = options.sshKey.trim();
  const userData = [
    "#cloud-config",
    `hostname: ${q(options.hostname)}`,
    "manage_etc_hosts: true",
    `timezone: ${q(options.timezone)}`,
    "users:",
    "  - name: pi",
    "    groups: [sudo]",
    "    shell: /bin/bash",
    "    lock_passwd: true",
    "    sudo: ALL=(ALL) NOPASSWD:ALL",
    ...(sshKey
      ? [
          "    ssh_authorized_keys:",
          `      - ${q(sshKey)}`,
          "enable_ssh: true",
          "ssh_pwauth: false",
        ]
      : []),
    "write_files:",
    "  - path: /boot/firmware/screen-url.txt",
    `    content: ${q(`${options.link}\n`)}`,
    "  - path: /usr/local/sbin/screen-setup.sh",
    "    permissions: '0755'",
    "    encoding: b64",
    `    content: ${base64(options.setupScript)}`,
    "runcmd:",
    // Retry for about 10 minutes while the network comes up.
    "  - [sh, -c, 'for i in $(seq 30); do /usr/local/sbin/screen-setup.sh && exit 0; sleep 20; done; exit 1']",
    "power_state:",
    "  mode: reboot",
    "  condition: true",
    "",
  ].join("\n");

  const files: { name: string; content: string }[] = [{ name: "user-data", content: userData }];
  if (options.wifi) {
    files.push({
      name: "network-config",
      content: [
        "network:",
        "  version: 2",
        "  renderer: NetworkManager",
        "  ethernets:",
        "    eth0:",
        "      dhcp4: true",
        "      optional: true",
        "  wifis:",
        "    wlan0:",
        "      dhcp4: true",
        "      optional: true",
        // Danish Wi-Fi rules allow channels 12 and 13.
        '      regulatory-domain: "DK"',
        "      access-points:",
        `        ${q(options.wifi.ssid)}:`,
        options.wifi.password ? `          password: ${q(options.wifi.password)}` : "          {}",
        "",
      ].join("\n"),
    });
  }
  return files;
}
