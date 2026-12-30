// Only for the browser. The pages that use this render after the sign-in, never on the server.

export type Phone = "iPhone" | "iPad" | "Android";

export function currentPhone(): Phone | null {
  const { userAgent, maxTouchPoints } = navigator;
  if (/Android/.test(userAgent)) return "Android";
  if (/iPhone|iPod/.test(userAgent)) return "iPhone";
  // iPads say they are a Mac, but no Mac has a touch screen.
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return "iPad";
  return null;
}

/** Chrome on iPhone has other names in its menus than Safari. */
export const isChromeOnIos = () => /CriOS/.test(navigator.userAgent);

/** Opened from the home screen, and not in a browser tab. */
export function isInstalledApp() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true)
  );
}

const SETUP_KEY = "family-device-setup";

/** Whether this phone has been through the guide, so it is only offered once. */
export function isDeviceSetUp() {
  try {
    return window.localStorage.getItem(SETUP_KEY) !== null;
  } catch {
    return true;
  }
}

export function setDeviceSetUp(done: boolean) {
  try {
    if (done) window.localStorage.setItem(SETUP_KEY, "1");
    else window.localStorage.removeItem(SETUP_KEY);
  } catch {
    // Without storage, the guide is never offered by itself.
  }
}
