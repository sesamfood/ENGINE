// Lists the pictures in assets/avatar, so the sites can load each one when an avatar needs it.
// Run it after adding or removing a picture: bun scripts/avatar-sprites.ts
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const names = readdirSync(join(root, "assets/avatar"))
  .filter((file) => file.endsWith(".png"))
  .map((file) => file.slice(0, -4))
  .sort();

writeFileSync(
  join(root, "lib/family/avatar-sprites.ts"),
  `// Made by scripts/avatar-sprites.ts.

/** The address of each picture in assets/avatar. */
export const spriteUrls: Record<string, string> = {
${names.map((name) => `  "${name}": new URL("../../assets/avatar/${name}.png", import.meta.url).href,`).join("\n")}
};
`,
);
