# Local dictation enhancements

## Purpose

本地听写允许用户按需整理定稿，并记住用户修正过的术语。即使不准备文字模型，基础语音仍可预览和一次上屏。

## ADDED Requirements

### Requirement: Optional local dictation cleanup

Windows 听写 SHALL 提供默认关闭的本地整理开关。启用后先处理明确的口头填充与星期修正，再用已准备的本地模型调整标点。模型结果 SHALL 保留词语、词序、事实及术语写法。模型失败 SHALL 显示实际原因并使用规则整理结果。已有的取消、目标校验和一次插入协议继续适用。

#### Scenario: 明确的口语自我修正
- **WHEN** 用户开启整理，听写包含口头填充和「周五，不，周四」一类明确修正
- **THEN** 整理结果使用最终日期，已配置词典继续生效，结果一次上屏

#### Scenario: 默认转写
- **WHEN** 整理开关和本地词典候选模型开关均关闭
- **THEN** 语音识别和确定性词典转换正常工作，全程不启动文字模型

### Requirement: Learn corrections to recent dictation

Windows 听写 SHALL 在成功完整上屏后，从原焦点输入框的一处明确术语手动修改中学习映射。仅存储学到的术语规则。自动添加的规则可以查看、禁用和删除，且低于手工配置的优先级。

#### Scenario: 修改刚上屏的术语
- **WHEN** 用户在原框中把刚听写的 Adam 改成 Atom，其他文本保持一致
- **THEN** 词典显示自动添加的 Adam 到 Atom 规则，下一次听写的预览与定稿应用它

#### Scenario: 输入目标改变
- **WHEN** 出现取消、部分发送、输入框无法验证、切换目标或无法确定的多处修改
- **THEN** 不产生自动规则
