# Configurable dictation model

## Purpose

Windows 听写可以在定稿时用 pi-ai 调用本机模型或用户自选的 OpenAI 兼容模型，使用明确来源的整理提示词，并保留既有输入安全。

## ADDED Requirements

### Requirement: Connect an OpenAI-compatible model

Windows 设置 SHALL 提供接口地址、API Key、模型 ID 和模型列表。Key SHALL 存入系统凭据并绑定完整地址。整理默认关闭。开启后只使用当前选择的本机模型或自定义接口。

#### Scenario: 读取模型或手填
- **WHEN** 用户提供地址与 Key 并读取模型
- **THEN** 可选择返回的模型，唯一模型可自动选中，模型列表缺失时可手填

#### Scenario: 地址变化
- **WHEN** 用户将接口地址改为不同地址
- **THEN** 之前绑定的 Key 不会被发送到新地址

### Requirement: Apply the dictation prompt through pi-ai

Windows 整理 SHALL 将本次定稿作为听写素材交给 pi-ai，提示词作为系统消息。模型完成的输出只在本会话当前、原控件和选区可验证时一次上屏。失败显示实际原因，沿用本次转写结果。

#### Scenario: 整理口语并保留意图
- **WHEN** 听写含口头词、明确纠正或用户口述的指令
- **THEN** 保留其原语言、意图、术语、数字和否定，按有效提示词整理为直接可用的正文

#### Scenario: 原位提交与失败
- **WHEN** 用户在等待期间按 Esc 或模型失败
- **THEN** 取消时没有晚到输出，失败时仅尝试原转写的一次提交
