import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "dist");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  absWorkingDir: root,
  entryPoints: {
    background: "src/background.ts",
    popup: "src/popup/popup.ts",
    options: "src/options/options.ts",
    "content-deepseek": "src/content/deepseek.ts",
    "content-kimi-platform": "src/content/kimi-platform.ts",
  },
  bundle: true,
  outdir: dist,
  format: "esm",
  target: ["chrome114"],
  platform: "browser",
  sourcemap: false,
  logLevel: "info",
});

cpSync(resolve(root, "manifest.json"), resolve(dist, "manifest.json"));
cpSync(resolve(root, "src/popup/popup.html"), resolve(dist, "popup.html"));
cpSync(resolve(root, "src/popup/popup.css"), resolve(dist, "popup.css"));
cpSync(resolve(root, "src/options/options.html"), resolve(dist, "options.html"));
cpSync(resolve(root, "src/options/options.css"), resolve(dist, "options.css"));
cpSync(resolve(root, "icons"), resolve(dist, "icons"), { recursive: true });

console.log("插件已构建到 extension/dist");
