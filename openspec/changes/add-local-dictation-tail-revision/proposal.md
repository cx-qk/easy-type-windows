# Proposal

## Why

EasyType 的 Windows 录音桥接目前在结束后才交付完整音频，用户按住右 Alt 讲话时看不到识别文字和回改。复用本地 DSH SenseVoiceSmall INT8，让用户边说边确认文字、松键一次上屏，同时缩减为仅语音输入的桌面产品。

## What Changes

- 在现有浮层显示已定稿的句子和可替换的当前句。Silero VAD 检测到停顿时定稿，松开按住的右 Alt 时完成最后一段，并通过现有输入链路插入文本。
- 复用 DSH 的 SenseVoiceSmall INT8、Silero VAD、模型缓存和进程生命周期。麦克风到定稿都使用本地音频和同一个模型实例。
- 让用户已有的本地纠错词典在纯转写路径生效，支持明确的词形、大小写和读法替换。保持模型自带的标点和数字格式化。
- 新增默认关闭的 pi-ai 本地词典转换。用户明确开启时，仅在定稿后做一次配置词形的上下文选择，复用已准备的本地文本模型。开关关闭时无需文本模型。
- **BREAKING** Windows EasyType 的产品入口收敛到语音输入、词典、历史和所需设置。旧的语音翻译、搜索、问答、选中文字改写及通用 LLM 整理配置在此模式下无效，保留已有本地配置和词典数据以兼容升级。
- 用同一套可公开复现的音频衡量回改、术语命中、首字及上屏延迟、CPU 和进程树内存。对 Typeless 的准确率和内存对比以实际测量为准。

## Capabilities

### New Capabilities

- `local-dictation` — Windows 本地语音输入、浮层句子回改、确定性词典替换和安全上屏。

### Modified Capabilities

## Impact

涉及 Tauri/React 录音桥接、DSH 识别子进程和本地通信、Rust 转写和快捷键分流、Capsule 预览、设置和模型准备入口。当前项目没有已归档的 OpenSpec 主规格。公司电脑的实验作为交互参考，方案基于本仓库和公开模型文档独立实现。
