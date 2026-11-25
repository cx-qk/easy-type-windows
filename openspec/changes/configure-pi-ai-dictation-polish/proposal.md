# 通过 pi-ai 接入听写整理模型

## Why

现有 Windows 听写整理只连接内置模型，而且限制模型仅改标点。用户希望沿用之前确认的提示词，并能像 DSH 一样填写接口地址和 Key 选择模型。

## What Changes

- 定稿整理通过 pi-ai 支持已准备的本机模型和用户配置的 OpenAI 兼容接口。
- 自定义接口可读取模型列表。只有一个可用模型时自动选中，也可手填模型 ID。
- 整理采用已确认的 EasyType 听写提示词，支持清理口头语、明确的自我修正、断句和必要的条列。
- 整理默认关闭。启用自定义接口时，只向用户填写的地址发送已识别的听写文本。

## Capabilities

### New Capabilities

- `configurable-dictation-model` 管理本地与自定义整理来源、凭据和定稿调用。

### Modified Capabilities

## Impact

涉及 Windows 语音设置、系统凭据、本地运行时、pi-ai 和安装包验收。
