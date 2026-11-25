# Windows 听写快捷键

## Why

EasyType 和 Typeless 在 Windows 都使用右 Alt。EasyType 的新配置目前需要一直按住，习惯点按听写的用户松手时会提前结束录音。

## What Changes

- Windows 新配置采用点按右 Alt 开始、再次点按结束。
- 已保存的触发方式继续由用户设置决定。「按住说话」仍可以随时选用。
- 沿用当前句回改、停顿定稿、原输入框校验和单次上屏的会话行为。

## Capabilities

### New Capabilities

- `windows-dictation-trigger` 管理 Windows 听写的默认触发方式及用户选择。

### Modified Capabilities

## Impact

涉及 Rust 配置默认值、前端初始化设置和 Windows 热键验收。
