import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "dist");

rmSync(dist, { recursive: true, force: true });
mkdirSync(resolve(dist, "renderer"), { recursive: true });

await build({
  absWorkingDir: root,
  entryPoints: {
    main: "src/main.ts",
    preload: "src/preload.ts",
  },
  bundle: true,
  outdir: dist,
  outExtension: { ".js": ".cjs" },
  format: "cjs",
  platform: "node",
  target: ["node20"],
  external: ["electron"],
  sourcemap: false,
  logLevel: "info",
});

await build({
  absWorkingDir: root,
  entryPoints: { renderer: "src/renderer/renderer.ts" },
  bundle: true,
  outdir: resolve(dist, "renderer"),
  format: "iife",
  platform: "browser",
  target: ["chrome114"],
  sourcemap: false,
  logLevel: "info",
});

cpSync(resolve(root, "src/renderer/index.html"), resolve(dist, "renderer/index.html"));
cpSync(resolve(root, "src/renderer/styles.css"), resolve(dist, "renderer/styles.css"));
cpSync(resolve(root, "icons"), resolve(dist, "icons"), { recursive: true });

console.log("桌面小组件已构建到 desktop-widget/dist");
