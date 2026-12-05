# easy-type-windows

Windows 语音输入桌面应用，应用名称为 **Easy Type**。使用 SenseVoiceSmall 在本机识别语音，按右 Alt 开始听写，再按一次结束并将文字输入当前编辑框。可选连接自己的模型 API，整理听写文字或识别词典术语。

基于 [OpenTypeless](https://github.com/tover0314-w/opentypeless) 修改，使用 MIT 许可证，保留上游版权和来源记录。当前发布和验收范围为 Windows x64。

## 安装和使用

1. 从 [Releases](https://github.com/cx-qk/easy-type-windows/releases) 下载 Windows 安装包并安装。需要 Windows 10/11 x64；安装包包含 Microsoft Edge WebView2 离线安装组件，会检查并修复缺失的运行时。
2. 在「设置 → 语音识别」下载并准备本地语音组件。首次需要联网下载识别引擎、SenseVoiceSmall INT8 和 Silero VAD；模型会按固定 SHA-256 校验，也可以导入已有模型。
3. 选择有声音输入的麦克风，将光标放进目标应用的编辑框。按右 Alt 开始听写，再按一次结束。按 Esc 取消。
4. 如需听写整理，在「设置 → AI 润色」选择服务商或自定义模型 API，填写接口地址、API Key 和模型 ID，开启「听写整理」并保存。

录音和本地语音识别在电脑上完成。准备好语音组件后，关闭听写整理和智能词典即可离线转写。启用模型 API 功能时，相关文字会发送到你配置的服务；API Key 按接口地址存入系统凭据库。

本地历史、设置、模型和识别组件保存在 `%APPDATA%\com.easytype.desktop`。卸载后若需清除这些数据，可退出应用后删除该目录。

## 开发和构建

需要 Node.js 24、Rust stable、Visual Studio 2022 C++ Build Tools（含 Windows SDK）、CMake 3.16+ 和 WebView2。请在 Visual Studio 开发者 PowerShell 中运行原生构建命令。

```powershell
git clone https://github.com/cx-qk/easy-type-windows.git
cd easy-type-windows
npm ci
npm ci --prefix runtime --ignore-scripts
npm run desktop:prepare
npm run desktop:dev
```

`desktop:prepare` 准备开发所需的独立 Node 运行时；打包时会自动执行该步骤。生成 NSIS 安装包：

```powershell
npm run desktop:build -- --bundles nsis
```

输出位于 `src-tauri/target/release/bundle/nsis/`。CI 会在干净的 Windows runner 上测试并构建安装包。

## 验证

```powershell
npm run build
npm run lint
npm test
npm run runtime:test
cargo test --manifest-path src-tauri/Cargo.toml --all-targets --locked
```

准备好本地语音组件后，可使用 16 kHz、单声道、PCM WAV 验证真实模型转写、流式结果和取消后重试：

```powershell
node runtime/acceptance.mjs path/to/16k-mono.wav
```

安装包和 Windows 沙盒验证方法见 [Windows 验收](docs/WINDOWS_ACCEPTANCE.md)。音频样本测试与真实麦克风测试分别记录。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| `src/` | React / TypeScript 界面 |
| `src-tauri/` | Rust / Tauri 桌面、快捷键、输出与本地存储 |
| `runtime/` | SenseVoice、Silero VAD 和 pi-ai 模型接口 |
| `scripts/` | 运行时准备、打包和验收脚本 |
| `openspec/` | 功能设计与规格 |
| `docs/` | 项目文档及历史研究记录 |

## 来源与许可

[MIT License](LICENSE) · [开源来源](THIRD_PARTY.md) · [第三方通知](THIRD_PARTY_NOTICES.md)

语音模型和第三方组件各自适用其上游许可证。模型下载位置和校验值固定在 `runtime/speech-assets.json`；保留的上游代码及提示词来源见 `runtime/opentypeless-provenance.json`。
