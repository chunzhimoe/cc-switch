import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { arch, platform } = process;
const cpu = { x64: "x86_64", arm64: "aarch64" }[arch];
const targetOs = { linux: "unknown-linux-gnu", win32: "pc-windows-msvc" }[
  platform
];
if (
  !cpu ||
  !targetOs ||
  (platform === "linux" &&
    !process.report.getReport().header.glibcVersionRuntime)
) {
  console.error(
    "Local packaging requires native x64/arm64 Windows or glibc Linux. macOS/DMG is not built.",
  );
  process.exit(1);
}

const root = new URL("../", import.meta.url);
const { version } = JSON.parse(
  readFileSync(new URL("package.json", root), "utf8"),
);
const summary = `src/whats-new/${version}.json`;
if (!existsSync(new URL(summary, root))) {
  console.error(
    `Missing ${summary}; write the in-app summary before packaging.`,
  );
  process.exit(1);
}

const linux = platform === "linux";
const { error, status } = spawnSync(
  process.execPath,
  [
    fileURLToPath(new URL("node_modules/@tauri-apps/cli/tauri.js", root)),
    "build",
    "--target",
    `${cpu}-${targetOs}`,
    "--bundles",
    linux ? "appimage,deb,rpm" : "msi",
    "--config",
    '{"bundle":{"createUpdaterArtifacts":false}}',
  ],
  {
    cwd: fileURLToPath(root),
    stdio: "inherit",
    env: linux
      ? {
          ...process.env,
          LINUXDEPLOY_EXCLUDED_LIBRARIES:
            process.env.LINUXDEPLOY_EXCLUDED_LIBRARIES ??
            "libwayland-*.so*;libXcursor.so*;libxkbcommon.so*",
        }
      : process.env,
  },
);
if (error) console.error(error.message);
process.exitCode = status ?? 1;
