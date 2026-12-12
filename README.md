# easy-type-windows

Windows 语音输入桌面应用，应用名称为 **Easy Type**。使用 SenseVoiceSmall 在本机识别语音，按右 Alt 开始听写，再按一次结束并将文字输入当前编辑框。可选连接自己的模型 API，整理听写文字或识别词典术语。

基于 [OpenTypeless](https://github.com/tover0314-w/opentypeless) 修改，使用 MIT 许可证，保留上游版权和来源记录。当前发布和验收范围为 Windows x64。

## 安装和使用

1. 从 [Releases](https://github.com/cx-qk/easy-type-windows/releases) 下载 Windows 安装包并安装。需要 Windows 10/11 x64；安装包包含 Microsoft Edge WebView2 离线安装组件，会检查并修复缺失的运行时。
2. 在「设置 → 语音识别」下载并准备本地语音组件。首次需要联网下载识别引擎、SenseVoiceSmall INT8 和 Silero VAD；模型会按固定 SHA-256 校验，也可以导入已有模型。
3. 轻按右 Alt 开始听写，再按一次结束。可以先说话，再把光标放到目标编辑框。按 Esc 取消。在设置中也可以选择按住说话、松开提交。
4. 如需听写整理，在「设置 → AI 润色」选择服务商或自定义模型 API，填写接口地址、API Key 和模型 ID，开启「听写整理」并保存。

录音和语音识别在电脑上完成。准备好语音组件后，关闭听写整理和智能词典即可离线转写。模型 API 功能会将相关文字发送到你配置的服务。API Key 按接口地址存入系统凭据库。

### Windows 快捷操作

| 默认按键 | 操作 |
| --- | --- |
| 右 Alt | 轻按开始，再按结束。切换模式中按住约 600 毫秒会取消本次启动 |
| 右 Alt + 空格 | 语音提问，按右 Alt 结束。选中文字后可口述改写要求，尽量保持选区不变 |
| 右 Alt + 右 Shift | 翻译听写内容，按右 Alt 结束。设置中可以选择目标语言 |
| 左 Ctrl + 右 Shift + V | 在当前输入框粘贴本次启动后的上一条听写结果 |

提问和翻译需要配置文字模型。使用提问时，编辑器能提供的选中文字会一并发送。普通听写不会把选中文字发给模型。回答会在独立窗口展示。改写时若选区变化，使用复制按钮取回结果。

「设置 → 通用」中可以调整录音提示音、背景音频静音、翻译语言和录音留存。默认不保存原始录音。开启留存后，每分钟约占 1.9 MB。历史记录支持回放、导出到下载目录和重新识别，重识别结果单独展示，原记录保持不变。删除历史记录会同时删除对应的本地录音，已导出的文件单独保存。

历史统计按有时长的转写计算，中文按字、英文按词。预计节省时间以每分钟手打 40 字为基准，旧记录的时长可能包含模型处理耗时。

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
