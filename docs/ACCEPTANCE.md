# Easy Type 0.1.0 验收记录

> 这份文档记录早期版本。当前安装、模型配置与验收命令见 [项目说明](../README.md)。

环境：Windows x64，2026-11-15。

## 普通输入阻碍与中文提示词续做

用户明确指出普通打字或快捷键被吞。已退出常驻程序，保持桌面输入可用；最终新版尚未启动。

- 已用原生输入窗口复现 Ctrl+右 Alt 误启动录音，证据为 `artifacts/desktop-ordinary-input-before/acceptance.json`。
- Windows 监听改为判断完整按键集合：其他修饰键先按时直接放行；单独听写 Alt 成对处理，重复动作不重触发；右 Alt 先按后跟普通键时，取消准备并按序把完整组合交给系统。录音处理移出同步键盘钩子。
- 新增 15 项原生窗口桌面检查，覆盖组合键、IME 处理、实际复制和粘贴；另加隔离 Chrome 输入框检查。曾采用的 Alt 全放行方案已在 Chrome 中实测失败，最终方案需要继续复验；桌面焦点切换会自动中止注入，避免按键进入用户其他窗口。
- 本地普通听写已接入 OpenTypeless 中文原文，固定来源及哈希见 `runtime/opentypeless-zh-provenance.json`。保留原模型和 DSH 原识别。没有增加内容保真拦截、列表后处理或隐藏语言回退。
- 中文原文提示词的 11 组真实模型对照保存在 `artifacts/zh-original-plain-evaluation.log`。常见中文句子保留中文，复杂句仍有改意、复制示例和执行原文命令的错误；因此不能宣布整理质量或整体 Typeless 体验通过。

最终新包系统按键、Chrome 和实际中文整理回填复验尚未完成。静态来源核对与单元测试不能替代这些检查。

本轮最终源码的 621 项 Rust 测试通过，记录为 `artifacts/logs/artifacts-rust-typing-no-postprocess.log`。中文来源原文已与固定提交再次核对一致。

新安装包已生成并解包核对，记录为 `artifacts/release-typing-original-zh-final.json`：包内 35 个 DSH 包、585 个原始文件及运行时适配器一致；程序包含完整中文原文提示词，不包含已撤回的内容拦截。安装包 SHA-256 为 `7e5206d1f74688c4d35c24ed866b80ce08fde9f51801cc990089cb592cfe3364`。当前常驻路径尚未替换，程序保持退出，等待最终桌面复测。

## 此前右 Alt 初步修复记录

此前已完成右 Alt 重复事件、录音取消和原生输入框回填的初步修复，随后用户报告仍阻碍普通输入，因此下面的 11 项旧包通过记录不代表当前最终验收。与本机 Typeless 2.2.1 的逐项核对及剩余工作见 [功能对齐执行表](TYPELESS_PARITY.md)。

- 修复右 Alt 重复按下事件外泄：之前重复 keydown 传给 Windows，keyup 被拦截，留下系统 Alt 按下状态；现在重复事件一并拦截，动作不重复触发，松开后系统 Alt 状态归零。
- 补齐 Esc 取消，覆盖准备录音、录音、识别和整理阶段；空闲与实际插入阶段释放 Esc。修改快捷键设置后继续可取消。
- 准备麦克风时主动取消，不再误报为录音启动失败；取消后迟到的准备或识别结果不会写回。
- 最终安装包内程序的11项系统按键/原生输入框回归全部通过，包括默认切换模式、可选按住模式和完整中文回填；无页面异常或流水线错误，测试后恢复配置与文本剪贴板。使用受控麦克风音频和 Windows 注入按键，尚未覆盖物理键盘及所有外部应用。

证据：[安装包内程序桌面回归](../artifacts/desktop-hotkey-package-final/acceptance.json)、[本轮包清单](../artifacts/release-hotkey-final.json)。本轮未修改模型、DSH 原录音代码或 OpenTypeless 原提示词，既有中文整理质量问题尚未解决。

## 当前实现

- Windows 听写默认右侧 Alt，按一次开始、再次按下结束；物理左右 Alt 分开处理，保存/重启保留。
- 桌面录音已从 CPAL 改为 DSH 原始浏览器录音代码：回声消除、降噪、MediaRecorder、解码、OfflineAudioContext 16 kHz 重采样、PCM WAV 编码均执行原代码。桥接层不再另做音频处理。
- Windows 主窗口在已发起录音时授权麦克风；取消会释放音轨。真实麦克风的首次授权、取消和再次录音均已验证，不保存长期授权。短录音会等待正在唤醒的原 DSH 工作进程就绪，再提交同一份 WAV。
- SenseVoiceSmall、Silero VAD、切段、队列、模型准备和识别工作进程继续执行 DSH 原插件。
- 普通本地听写使用本轮指定的 OpenTypeless 中文原文提示词；词典、纠错和用户文风设置保留。选区与显式翻译继续使用各自的操作协议。
- LFM 配置采用有来源的 temperature=0.1、top_k=50、repeat_penalty=1.05。Windows 使用 Vulkan0、99 GPU layers、4 CPU threads，GPU 失败回退 CPU，模型在后台加载并常驻。
- 无账号或付费 API 要求；本机模型已下载。Mac 两种架构保留构建配置，尚未完成实机验收。

**尚未通过：复杂句整理质量。** 此前完整英文原提示词会把中文改成英文，采样对照未解决。本轮中文原文提示词能让常见中文样本保持中文，但复杂句仍有改意或执行原文命令的问题。模型输出没有隐藏替换或语言回退；不能把整体 Typeless 体验判为通过。

## 检查结果

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| 前端测试 | 507 项通过 | `artifacts/logs/artifacts-test-hotkey.log` |
| 本轮 Rust 测试 | 621 项通过 | `artifacts/logs/artifacts-rust-typing-no-postprocess.log` |
| 运行时测试 | 10 项通过 | `artifacts/logs/artifacts-runtime-hotkey.log` |
| TypeScript、ESLint | 通过 | `artifacts/logs/artifacts-build-hotkey-final.log`、`artifacts/logs/artifacts-lint-hotkey.log` |
| DSH 原始文件 | 585 个文件 SHA-256 一致 | `runtime/dsh-provenance.json` |
| 本轮安装包完整性 | 包内 35 个包、585 个原始文件、5个运行时适配器与来源记录一致；中文原文已编入程序 | `artifacts/release-typing-original-zh-final.json` |
| DSH 录音代码块 | 与原插件字节一致 | `runtime/dsh-audio-provenance.json` |
| 原提示词、上下文规则、协议 | 与固定 OpenTypeless 上游字节一致 | `runtime/opentypeless-provenance.json` |
| 当前普通听写中文原文 | 与另一 OpenTypeless 固定提交中的中文默认提示词一致 | `runtime/opentypeless-zh-provenance.json` |
| 录音生命周期 | 提前 stop、迟到 ready、解码中 cancel、重复 stop、载体失败回归通过 | `src/hooks/__tests__/useDshCapture.test.tsx` |
| 此前真实麦克风 | 未使用模拟麦克风；合法录音成功、取消后音轨结束、取消后可再次录音 | `artifacts/mic-permission-after.json` |
| 此前包桌面复测 | 真实麦克风开始/取消、设置保存还原、历史、本地 LFM 连接、右 Alt 原生 hook 注册共9项通过，无 JS 错误 | `artifacts/desktop-acceptance.json` |
| 此前包系统按键与回填 | 11项通过；未覆盖随后复现的普通组合键与 Chrome 问题，不作为当前最终验收 | `artifacts/desktop-hotkey-package-final/acceptance.json` |
| 最新包桌面输入 | 尚待连续桌面空档，未启用 | 当前最终包尚未运行 |

依赖审计既有未解决项：前端工程 7 项 moderate，原版 DSH 依赖 5 项 high；报告位于 `artifacts/*dependency-audit*.json`。

## 此前包完整录音链路对照

使用官方中文样本作为 48 kHz 模拟麦克风输入，真实执行 DSH 浏览器录音、降噪、回声消除与 16 kHz 重采样。捕获 WAV 为 249,644 字节/7.8 秒。将捕获的同一 WAV 交给已安装的 DSH 原模块，输出与应用原文完全一致：

> 开饭时间早上9点至下午5点。

最终安装包原文模式停止到历史/剪贴板约 **0.457 秒**，原版 DSH 单次识别约 **0.267 秒**。带 LFM 的一次热运行停止到最终输出约 **0.689 秒**，其中整理约 312 ms，但最终为英文，语言保留失败。两个新进程启动到 DSH 就绪约5.68～6.01秒。数字仅代表本机、该音频与该缓存状态。

两轮均通过测试专用载体记录 WAV 长度与 SHA-256：浏览器捕获的 WAV、原生服务交给 DSH 工作进程的 WAV、安装原版模块交给工作进程的 WAV 三者一致。原文轮249,644字节，整理轮251,564字节，MediaRecorder 持续时间导致两轮长度略有不同；每一轮内部的三份数据完全一致。

- [最终安装包完整 DSH 录音与原文输出](../artifacts/desktop-capture-release/acceptance.json)
- [最终安装包带 LFM 的完整录音链路](../artifacts/desktop-capture-release-polish/acceptance.json)
- [实际完整原提示词的参数对照](../artifacts/preserved-prompt-parameters.json)
- [大于 1000 stars 项目源码配置研究](MODEL_RUNTIME_RESEARCH.md)

以上 DSH reference 是“已安装全局原模块 + 受控录音及模型目录”的对照。用户已确认入口为 `dsh web`，本机默认 web profile 的原生合成配置目前没有启用语音 bundle；尚未确定此前实际使用页面的语音来源。详见 [本机 DSH 配置核对](DSH_LOCAL_CONFIGURATION_AUDIT.md)。未覆盖所有外部应用输入框和物理右 Alt 按键。测试用原生剪贴板输出避免改动其他应用，并还原测试前配置与剪贴板。

测试设置 `EASY_TYPE_OFFLINE=1` 阻断本地运行时非回环 fetch；没有模拟整台操作系统断网。使用真实 ONNX、GGUF、llama.cpp，没有云推理替代。

## 安装与复验

安装包位于 `src-tauri/target/release/bundle/nsis/Easy Type_0.1.0_x64-setup.exe`。权重保存在 `%APPDATA%\com.easytype.desktop\models`；安装包携带独立 Node、DSH 与 llama.cpp，其他电脑首次需下载或导入模型。

本轮最终安装包74,426,934字节，SHA-256为 `9d14b6a3539c558a4947c5f30a735462fe68442b048b6b9f15bc01e2defdb432`。程序与安装包的文件信息和未通过项见 [本轮包清单](../artifacts/release-hotkey-final.json)。本机试用入口仍为 `artifacts/installed-permission-final/easy-type.exe`，已更新为该安装包内程序，SHA-256为 `3cc71c090d507633cacd00813eea7fc3d7ddcd4c90ace91ec243a02a4d0eaa1c`。旧程序保留在 `artifacts/installed-hotkey/easy-type.exe`。

```powershell
npm test
npm run runtime:test
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run desktop:build -- --bundles nsis
node scripts/desktop-capture-acceptance.mjs '<程序路径>'
node scripts/desktop-capture-acceptance.mjs '<程序路径>' --polish
node scripts/desktop-hotkey-acceptance.mjs '<程序路径>' '<报告目录>'
```

当前包的模型整理质量未通过；安装器、卸载器完整流程和 macOS 实机仍未验收。本地 Typeless 2.2.1 目前只有静态资源对照，原生桌面查看连接不可用。
