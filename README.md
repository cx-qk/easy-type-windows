# Easy Type

面向 Windows 和 macOS 的语音输入桌面应用。录音和语音识别在本机完成。你可以直接输入转写，也可以连接模型接口来整理文字或识别词典术语。

## 使用

1. 在「设置 → 语音识别」下载并准备本地语音组件。
2. Windows 默认按右 Alt 开始听写，再按一次结束并输入文字。macOS 默认使用 Fn。
3. 如需听写整理，在「设置 → AI 润色」选择「第三方模型服务商」或「自定义模型 API」。填写或确认接口地址，输入 API Key，获取模型列表或手填模型 ID。开启「听写整理」并保存设置。

模型接口使用 OpenAI Chat Completions 协议，由 pi-ai 发起请求。API Key 按接口地址存入系统凭据库。准备好本地语音组件后，关闭听写整理和智能词典即可离线转写。

## 项目目录

- src 和 src-tauri 分别存放 React 界面和 Tauri 桌面代码。
- runtime 负责本地语音识别和 pi-ai 模型请求。语音组件为 SenseVoiceSmall、sherpa-onnx 和 Silero VAD。
- scripts 用于准备构建、打包和验收。artifacts 保存本地验收输出和历史日志。
- docs 保存产品和研究文档，openspec 保存提案和规格。组件来源见 [开源来源](THIRD_PARTY.md)。

## 开发和构建

需要 Node.js 24、Rust stable 和对应平台的 Tauri 构建工具。Windows 需要 Visual Studio C++ Build Tools，macOS 需要 Xcode Command Line Tools。

~~~sh
npm ci
npm ci --prefix runtime --ignore-scripts
npm run desktop:prepare
npm run desktop:dev
~~~

~~~sh
npm run build
npm run lint
npm test
npm run runtime:test
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run desktop:build
~~~

Windows 可使用 npm run desktop:build -- --bundles nsis，在 macOS 上可生成 DMG。模型缓存位于独立应用数据目录。Windows 打包后可执行 node scripts/verify-desktop-package.mjs --staged 核对暂存内容。使用已准备好的语音模型，可运行 node runtime/acceptance.mjs path/to/16k-mono.wav 验证真实转写、结束录音和取消后重试。
