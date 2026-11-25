# 开源来源

Easy Type 保留各来源项目的许可证和版权信息。原始 OpenTypeless 的 MIT 许可证见根目录 `LICENSE`。

| 来源 | 固定版本 | 复用内容 |
| --- | --- | --- |
| [OpenTypeless](https://github.com/tover0314-w/opentypeless) | `f5ad60298f535e0fff716a749802138ee409dea7`，1.1.64 | Tauri 桌面工程、录音宿主、快捷键、悬浮条、输出、历史、词典、场景和整理提示词 |
| [OpenTypeless 中文提示词](https://github.com/joeyzenghuan/OpenTypeless/blob/49a82712bda2a772bbf752ea717df90755447334/OpenTypeless/App/OpenTypelessApp.swift) | `49a82712bda2a772bbf752ea717df90755447334`；上游 README 声明 MIT | `stopVoiceInput` 中的默认中文 systemPrompt，原文保存在 `src-tauri/src/llm/prompts/opentypeless.zh.txt` |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) | 本地安装语音模块 0.2.2-rc.1 | 完整 SenseVoice 识别服务、原始 worker、Silero VAD、模型下载与校验、队列及本地子进程实现 |
| [LiquidAI LFM2.5](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-GGUF) | GGUF Q4_K_M，修订 `8ed288026e23958ad9dfa92d53ed773a8eee7125` | 本地整理模型，下载后使用 |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | `b12359` | 随平台打包的本地推理运行程序 |
| [Node.js](https://nodejs.org/) | 24.x | 独立 DSH 本地运行时 |

DSH 原始文件位于 `runtime/vendor`；各包版本、许可标识和 585 个搬入文件的 SHA-256 位于 `runtime/dsh-provenance.json`。应用通过 `runtime/dsh.mjs` 提供宿主适配，未修改这些搬入文件。

桌面录音已接回 DSH 原始浏览器采集实现。`src/vendor/dsh-audio.js` 的采集代码块逐字复制自原插件，SHA-256 见 `runtime/dsh-audio-provenance.json`；回声消除、降噪、MediaRecorder、解码、16 kHz 重采样、PCM WAV 编码均执行原代码。`src/hooks/useDshCapture.ts` 和原生 `audio/browser.rs` 只负责桌面事件与音频载体连接。WAV 拆封后 PCM 样本不变，再封装的容器通过字节级往返测试；识别、VAD、切段、起音回填、ITN、合并、下载及工作进程继续执行 DSH 原代码。

本地安装的 Typeless 2.2.1 用于体验对照；当前完成了静态资源核对，实际窗口对照仍待桌面查看连接恢复。

OpenTypeless 的 `src-tauri/src/llm/prompt.rs`、上下文策略、协议与 SSE 解析仍保留固定上游来源记录。根据本轮用户要求，本地普通听写改用另一 OpenTypeless 项目的中文原文提示词及其 Chat Completions 消息形式（system 提示词、user 原始转录）。选区操作和显式翻译保留各自的操作协议；用户词典、纠错和文风设置可追加中文说明。中文原文的固定提交及 SHA-256 见 `runtime/opentypeless-zh-provenance.json`。

整理接口连接本地 LFM2.5-1.2B-Instruct。采样仍采用 temperature=0.1、top_k=50、repeat_penalty=1.05；Windows 的 Vulkan 优先、CPU 回退和常驻加载依据见 `docs/MODEL_RUNTIME_RESEARCH.md`。`runtime/llm-proxy.mjs` 保留 messages，不检查语义、不额外处理列表、不缓存完整响应后重发。继续遵守用户此前要求，不添加内容保真拦截、列表后处理或隐藏语言回退；中文提示词的接入不代表模型复杂句整理质量已经通过。
