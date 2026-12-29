export function safeRedirect(value: unknown, fallback: string) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\u0000-\u0020\u007f-\u009f]/.test(value)
  ) {
    return fallback;
  }

  const origin = "https://internal.invalid";
  const destination = new URL(value, origin);
  if (destination.origin !== origin || destination.pathname.startsWith("//")) {
    return fallback;
  }

  return `${destination.pathname}${destination.search}${destination.hash}`;
}
