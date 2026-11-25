# Windows dictation trigger

## Purpose

Windows 语音听写提供点按和按住两种触发方式，用户选择的模式决定停止时机。会话结束仍在原目标校验之后只上屏一次。

## ADDED Requirements

### Requirement: Press once to start and once to stop

新 Windows 配置 SHALL 以右 Alt 和点按模式开始。用户通过听写设置保存的模式 SHALL 在重新启动时继续生效。

#### Scenario: 新配置点按听写
- **WHEN** 用户点按右 Alt、松手说话，再点按右 Alt
- **THEN** 第一次松手继续录音，第二次点按结束会话，向原输入框一次上屏

#### Scenario: 已保存按住模式
- **WHEN** 用户保存按住模式并重新启动
- **THEN** 按下时开始，松开时结束

#### Scenario: 普通组合键
- **WHEN** 用户照常使用 Ctrl 或 Alt 组合键
- **THEN** 原生输入收到正常组合键，听写不提交
