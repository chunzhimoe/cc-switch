# 本地打包

CC Switch 的安装包在本机构建，不上传 Release，也不生成更新器元数据或签名。只支持原生 x64/arm64 Windows 和 glibc Linux；不构建 macOS/DMG。Mac 用户需要准备 Linux 或 Windows 主机/虚拟机。

## 通用要求

- 使用目标系统原生的 Node.js 和 pnpm，不要跨平台打包。
- Rust 版本由仓库根目录的 `rust-toolchain.toml` 固定，请让 rustup 自动安装并使用该版本。
- 构建前确认 `package.json` 当前版本存在对应的 `src/whats-new/<版本>.json`；打包脚本会检查这个应用内更新摘要。

```bash
pnpm install --frozen-lockfile
pnpm build
```

构建产物位于：

```text
src-tauri/target/<target>/release/bundle/
```

## Windows

支持原生 x64 和 arm64 Windows，输出 MSI。

需要预先安装：

- Visual Studio Build Tools 的 C++ 生成工具
- Windows SDK
- WebView2 Runtime
- WiX/MSI 打包所需工具链
- 相关 Windows 版本所需的 VBSCRIPT 组件
- arm64 构建如需 clang，请安装 LLVM

在原生 Windows 环境执行通用命令。不要用 macOS 或 Linux 交叉构建 Windows 安装包。

## Debian/Ubuntu Linux

支持原生 x64 和 arm64 glibc Linux，输出 AppImage、deb 和 rpm。

安装系统依赖：

```bash
sudo apt update
sudo apt install -y \
  build-essential \
  pkg-config \
  curl \
  wget \
  file \
  patchelf \
  libssl-dev \
  rpm \
  libgtk-3-dev \
  librsvg2-dev \
  libayatana-appindicator3-dev \
  libwebkit2gtk-4.1-dev \
  libsoup-3.0-dev \
  xdg-utils
```

随后执行通用命令。脚本会为 linuxdeploy 排除不稳定的 Wayland、Xcursor 和 xkbcommon 运行库；如需调整，可先设置 `LINUXDEPLOY_EXCLUDED_LIBRARIES`。

## GitHub 发布

`v*` 标签会触发 Windows/Linux 的 x64 和 arm64 Release 打包，不包含 macOS DMG。手动触发的工作流只上传 Actions artifacts，不发布 Release。`pnpm build` 的本地打包入口仍然单独保留，行为不变。
