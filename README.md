# Easy Type

本地运行的免费语音输入桌面应用，面向 Windows 和 macOS。

- 复用 OpenTypeless 的 Tauri 桌面工程、快捷键、悬浮条、输出、历史、词典和整理提示词。
- 直接运行本地 DSH 0.2.2-rc.1 的 SenseVoiceSmall、Silero VAD 和原始识别服务。
- 整理模型为本地 LFM2.5-1.2B-Instruct；普通听写采用 OpenTypeless 的中文原文提示词，来源见 `runtime/opentypeless-zh-provenance.json`。保留词典、用户文风设置及原流式结果处理，采样按该模型官方配置。
- 模型准备完成后，识别与整理支持离线运行，无账号和付费 API 要求。

产品范围见 [PRD](docs/PRD.md)，代码来源见 [开源来源](THIRD_PARTY.md)，实际通过项与尚未通过项见 [验收记录](docs/ACCEPTANCE.md)。与本机 Typeless 的逐项核对见 [功能对齐执行表](docs/TYPELESS_PARITY.md)。

## 项目目录

- `src/` 存放桌面界面，`src-tauri/` 存放 Tauri 宿主和原生代码。
- `runtime/` 存放本地识别与整理服务，`scripts/` 存放准备、打包和验收脚本。
- `docs/` 存放产品、验收和研究文档，`openspec/` 存放变更提案与规格。
- `artifacts/` 存放本地安装包和验收产物，历史日志位于 `artifacts/logs/`。

## 开发运行

需要 Node 24、Rust stable，以及对应平台的 Tauri 构建工具。Windows 需要 Visual Studio C++ Build Tools，macOS 需要 Xcode Command Line Tools。

```sh
npm ci
npm ci --prefix runtime --ignore-scripts
npm run desktop:prepare
npm run desktop:dev
```

开发环境首次准备会下载当前平台的 llama.cpp 运行程序，并暂存独立运行时。安装包用户无需自行安装这些开发依赖。

打开应用后在“本地模型”中准备识别模型和整理模型，也可导入已有的匹配模型。应用会校验固定文件的大小和 SHA-256。

## 检查与打包

```sh
npm run build
npm run lint
npm test
npm run runtime:test
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run desktop:build
```

Windows 可使用 `npm run desktop:build -- --bundles nsis`。macOS 在对应架构的 Mac 上生成 DMG。工作流 `.github/workflows/easy-type-build.yml` 分别配置 Windows x64、macOS arm64、macOS x64 构建；本机 Windows 构建不代表 Mac 已验收。

安装产物位于 `src-tauri/target/release/bundle`。模型属于用户数据，保存在独立应用数据目录，不放进 Git 或默认安装包。

## 真实模型验收

`node --use-env-proxy runtime/acceptance.mjs` 启动私有本地运行时，下载并校验真实模型，验证原始 DSH 文件哈希，并实际调用本地 LFM。可通过 `EASY_TYPE_DATA` 指定已准备的应用数据目录。

验收记录位于 `artifacts`；自动化测试通过、真实模型通过、实际输入框通过和平台打包通过分别记录。
