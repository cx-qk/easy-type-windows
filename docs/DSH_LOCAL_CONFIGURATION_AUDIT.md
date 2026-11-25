# 本机 DSH 实际语音配置核对

> 这份文档记录早期版本。当前安装、模型配置与验收命令见 [项目说明](../README.md)。

核对时间：2026-11-15。用户已确认实际入口是 `dsh web`。本次只读检查安装元数据、启动/设置源码和语音相关参数；未读取凭证、账号 token 或私人录音，未修改 DSH 配置。

## 当前结论

本机当前全局 `dsh web` 的默认 `web` profile **没有启用语音 bundle**。目前不能把 Easy Type 使用的 SenseVoice 插件默认值称为“已核对与用户实际 DSH 一样”。用户之前实际使用语音时的运行参数、入口或配置状态尚未取证。

这来自原 DSH 配置合成器的只读合成结果：从当前 profile 的 bundle manifest 读取全部 patch（base 1 个、web 5 个），叠加 profile patch 与可选 home patch，使用原 `composeEntries`，得到 **196 行配置、0 个 speech/voice/sensevoice/microphone 条目、0 个合成 warning**。只输出这些计数和语音条目，没有输出其他配置。

没有运行 CLI 的 `--dump-config`：其实现会通过 `prepareProfile` 重写 `cordis.yml`，不符合本次只读要求。也没有为审计启动新的 DSH 服务、启用插件或下载 DSH 模型。

## 已验证的当前入口和配置

- 全局 npm 安装为 `C:\Program Files\nodejs\node_modules\@deepseek-ai\dsh`，版本 `0.2.2-rc.1`。
- `dsh.ps1`、`dsh.cmd` 和 `dsh` 均指向该安装的 `lib/bin.js`，未发现自定义启动包装。该版本把 `dsh web` 解析为 `dsh --profile web`，按 profile 的 patch 栈启动，没有额外自动注入语音的 web 分支。
- 默认 Harness home 为 `%USERPROFILE%\.dsh`。当前进程、用户级和机器级环境变量中未发现 `DSH_HOME` 覆盖；`.env` 加载器不允许 `.env` 设置 `DSH_` 启动变量。尚未取证的历史启动仍可能显式设置不同 home 或 `--patch`。
- `C:\Users\vyyu\.dsh\profiles` 仅发现 `web`，manifest 仅启用 `@deepseek-ai/dsh-base` 和 `@deepseek-ai/dsh-web-app`。
- profile 用户层只有通用 UI 设置 patch，没有语音条目；`.dsh\cordis.patch.yml` 不存在。
- 全局安装附带可选实验语音包，包括 `speech-to-text`、`speech-to-text-sensevoice`、`api-speech-to-text`、`client-ui-voice-input` 和 `voice-input-bundle`。包已安装不等于 profile 已启用。
- 本次检查时未发现启动参数含 DSH 的 `node.exe` 进程，浏览器库存没有 DSH 标签页。Chrome DevTools 连接超时，未从实际运行页面读取配置或麦克风偏好。

## 语音启用与参数来源

当前 web 并非采用另一个内置浏览器识别器或云识别默认值。语音由可选 `@deepseek-ai/dsh-experimental-voice-input-bundle` 挂载，其 patch 注册：

- `speech-to-text`：`defaultProvider: sensevoice-local`。
- `speech-to-text-sensevoice`：`dataRoot: dshHomePath('speech-to-text', 'sensevoice')`。
- 对应语音 API 和客户端语音 UI。

当前默认 home 下的模型路径会是 `C:\Users\vyyu\.dsh\speech-to-text\sensevoice`；本机该目录不存在。这只能佐证当前默认 home 没有这套模型，不能推断历史运行未使用其他 home。

| 配置 | 源码定义的位置 | 当前验证边界 |
| --- | --- | --- |
| provider / language | `speech-to-text` Settings entry；`configure()` 经 Config Editor 保存进 profile | 当前 profile 没有此 entry；实际历史选择未知 |
| precision / threads / VAD / 分段 | `speech-to-text-sensevoice` entry 的局部配置 | 只验证了插件默认值，不能冒充用户实际设置 |
| 麦克风选择 | 浏览器 localStorage 键 `dsh.voice-input.microphone`，对象字段 `id`、`label`；空 id 为系统默认设备 | 尚未读取实际 DSH 页面的该键 |
| 录音处理 | 原 `Recording.preview` 使用 `echoCancellation: true`、`noiseSuppression: true` 和所选 deviceId；MediaRecorder 解码后经 OfflineAudioContext 转 16 kHz 单声道，再编码 PCM16 WAV | 原代码已用于 Easy Type；实际浏览器、设备和权限仍影响采集 |

插件工厂默认值为：provider `sensevoice-local`、language `auto`、precision `int8`、threads `2`、segmentSeconds `30`、vadThreshold `0.5`、minSpeechSeconds `0.25`、minSilenceSeconds `0.5`、vadOnsetPaddingSeconds `0.3`。这是源码基线，不是已读取到的用户实际选项。

## 与 Easy Type 对照

Easy Type 当前 `runtime/dsh.mjs` 只向原模块 `Config` 传入 `dataRoot`，因此使用上述默认 precision、threads、VAD 和分段参数。识别语言 `multi` 映射到原插件 `auto`。Easy Type 模型缓存实际存在：

- `%APPDATA%\com.easytype.desktop\models\sensevoice-onnx\model.int8.onnx`，239,233,841 字节。
- 同目录 `tokens.txt`，315,894 字节。

此前“同一 WAV → 原模块 + Easy Type dataRoot”的对照可以验证搬入的识别实现与原模块一致，不能验证用户实际 `dsh web` 当时的 provider、模型精度、语言、线程、所选麦克风或启动覆盖参数一致。

Easy Type 已改用原 DSH 浏览器录音类，补上旧 CPAL 采集没有的浏览器降噪、回声消除、MediaRecorder 解码和 OfflineAudioContext 重采样链路。验收“与我本机 DSH 一样”仍需从实际运行中的 DSH 页面和进程取得语音配置及麦克风选择，再以同一原始音频对照识别，并单独比较真实录音耗时与结果。

## 核对涉及的源码

- CLI：`dsh/lib/bin.js`、`profile-boot-e2mS45fC.js`、`dump-config-D97dwXdd.js`。
- 配置：`dsh-app-boot/lib/index.js` 的 `composeEntries`、`readProfilePatches`、`renderConfigDump`。
- home：`dsh-home-paths/lib/index.js`。
- bundle：`dsh-experimental-voice-input-bundle/cordis.patch.yml`。
- 识别：`dsh-experimental-speech-to-text/lib/index.js`、`dsh-experimental-speech-to-text-sensevoice/lib/index.js`。
- 麦克风与录音：`dsh-experimental-client-ui-voice-input/lib/client.js`、`dsh-client-store/lib/index.js`。

用户确认 web 入口前曾检查独立桌面安装元数据；这些结果不再用于判断当前入口，也不构成“用户未安装”的结论。

Q8 镜像下载探测未开始，优先完成本次真实 DSH 入口核对；没有速度结果或新模型下载。
