# LFM 本地推理配置审计与同类项目对照

> 这份文档记录早期版本。当前安装、模型配置与验收命令见 [项目说明](../README.md)。

核查日期：2026-11-15。范围：保留 OpenTypeless 提示词，核对 LFM2.5-1.2B-Instruct 的模型文件、聊天模板、采样参数、加速与预热。诊断使用本机私有 CPU/Vulkan 服务，包含模板、分词和真实生成对照；生成记录与生产默认配置分别记录。

## 结论

已找到满足“大于 1000 stars”的同类语音输入桌面项目：OpenWhispr，且它直接提供与 Easy Type 相同的官方 LFM2.5-1.2B-Instruct-Q4_K_M 模型。可以参考其 Vulkan/Metal 优先、CPU 回退、显式上下文、模型常驻和模板计数方法。Handy 也符合 star 条件，但没有查到它为此 LFM 模型设置专用采样配置。

当前没有发现“下载成 Thinking 模型”“聊天角色错误”“BOS 缺失或重复”“提示词来自错误 fork”的证据。当前官方三项采样参数已对齐，但本地已有测试仍出现中文变英文、数字改意，因此内容质量尚未通过。推理加速有效不能等同于识别或整理正确。

实际完整请求也已逐项回查：system 5012字符、user 47字符，原文独立位于一对闭合的 transcription 标签内；操作为 dictate_insert，General 场景，Clean 风格，语言段明确保留原文。没有翻译、选中文本或自定义场景注入；代理没有将示例替换为正文，非流式直接推理也能复现错误。

## 1. 项目筛选与实际请求参数

Star 数取本次公开 GitHub 页面显示值，是近似值。

| 项目 | 本次 stars | 与本任务的关系 |
| --- | ---: | --- |
| [OpenWhispr](https://github.com/OpenWhispr/openwhispr) | 11.6k | 语音输入桌面端，内置本地 LFM 1.2B Q4_K_M，是最直接的配置参照 |
| [Handy](https://github.com/cjpais/Handy) | 38.7k | 离线语音输入桌面端，含 SenseVoice，整理调用兼容 OpenAI 接口 |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | 135k | 当前本地推理底座，核对模板、token 和服务默认值 |
| [Ollama](https://github.com/ollama/ollama) | 187k | 可参考加载与常驻方式；不能混用其 Thinking 变体参数 |
| [Unsloth](https://github.com/unslothai/unsloth) | 79.5k | 同模型发布说明提供另一组明确采样参数，可作固定提示词对照 |

### OpenWhispr：同模型，但应区分配置界面与真正发出的字段

固定源版本：`f178fa9fc359a44f43d3e2929dc560198e8addb9`。

[模型注册表](https://github.com/OpenWhispr/openwhispr/blob/f178fa9fc359a44f43d3e2929dc560198e8addb9/src/models/modelRegistryData.json#L1765) 注册了 `lfm2.5-1.2b-instruct-q4_k_m`，文件名为 `LFM2.5-1.2B-Instruct-Q4_K_M.gguf`，大小 `730895168`，官方仓库 `LiquidAI/LFM2.5-1.2B-Instruct-GGUF`，标记为 recommended。

其 [llama-server 启动方法](https://github.com/OpenWhispr/openwhispr/blob/f178fa9fc359a44f43d3e2929dc560198e8addb9/src/helpers/llamaServer.js#L367) 使用 `--jinja`、显式上下文，Windows/Linux 优先 Vulkan、Mac 优先 Metal，GPU 层数默认 99；启动失败再走回退。

实际本地非流式 [inference 请求](https://github.com/OpenWhispr/openwhispr/blob/f178fa9fc359a44f43d3e2929dc560198e8addb9/src/helpers/llamaServer.js#L940) 默认 temperature 为 0.7、max_tokens 为 512，并传 messages、stream=false。**这条传输路径没有发送 top_k、top_p、repeat_penalty**；其上游通用配置里的 topK=40、topP=0.9、repeatPenalty=1.1，不能当作真正生效的 LFM 专属参数。

另一个 [OpenAI 兼容请求参数路径](https://github.com/OpenWhispr/openwhispr/blob/f178fa9fc359a44f43d3e2929dc560198e8addb9/src/services/ai/chatRequestBody.ts#L51) 对默认整理任务用 temperature=0，自定义 systemPrompt 默认 0.3。两条路径不同，不应笼统宣称“OpenWhispr 的 LFM temperature 就是 0”。

### Handy：没有可直接照抄的 LFM 采样数值

固定源版本：`aca8985190c3ad7f361d8a80cb30f179513ed690`。

[llm_client.rs 的 ChatCompletionRequest](https://github.com/cjpais/Handy/blob/aca8985190c3ad7f361d8a80cb30f179513ed690/src-tauri/src/llm_client.rs#L114) 包含 model、messages、stream、可选 response_format 与禁用 reasoning 的兼容字段。该请求结构没有 temperature、top_p、top_k、repeat_penalty；因此它实际依赖提供方默认采样设置，不能虚构一套“Handy 推荐 LFM 参数”。

Handy 的 SenseVoice 实现使用 transcribe-cpp/GGML 路径，和当前要求保留的 DSH sherpa-onnx 路径不同。它可作桌面交互与接口管理参照，不能据此替换 DSH 识别实现并声称一致。

## 2. 官方参数与可以验证的差异

| 配置来源 | temperature | top_k | top_p | repetition/repeat penalty | 适用说明 |
| --- | ---: | ---: | ---: | ---: | --- |
| LiquidAI 当前原始 Instruct 模型卡 | 0.1 | 50 | 未显式给出 | 1.05 | 当前三项基准 |
| LiquidAI 官方 MLX bf16 模型卡 | 0.1 | 50 | 0.1 | 1.05 | 同模型另一官方导出说明 |
| Unsloth 同名 Instruct 模型卡 | 0.1 | 50 | 0.1 | 1.05 | 可作为严格固定提示词的采样对照 |
| llama.cpp b12359 默认值 | 0.8 | 40 | 0.95 | 1.0 | 显式请求字段会覆盖对应默认项 |

来源：[LiquidAI 原始模型](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct)、[LiquidAI MLX bf16](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-MLX-bf16#recommended-sampling-parameters)、[Unsloth 模型卡](https://huggingface.co/unsloth/LFM2.5-1.2B-Instruct#%F0%9F%97%92%EF%B8%8F-model-details)、[llama.cpp b12359 服务文档](https://github.com/ggml-org/llama.cpp/blob/b12359/tools/server/README.md)。

`temperature=0.1/top_k=50/repeat_penalty=1.05` 是有来源的基准；不能将它称为 OpenWhispr 的同模型专属实际请求参数。`top_p=0.1` 也有明确来源，但与当前原始模型卡存在差异，应以同一份提示词、同一批文本做对照后再选择。

Ollama 的 [lfm2.5-thinking:1.2b](https://ollama.com/library/lfm2.5-thinking:1.2b) 是 Thinking 变体，其 temperature=0.05 不能直接证明适合本项目的 Instruct 权重。若用 Ollama 加载本项目这份模型，官方 GGUF 页面给的是 [直接加载 Hugging Face 仓库](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-GGUF) 的方式。

## 3. 本地模型与模板实查

实查模型位于 `%APPDATA%/com.easytype.desktop/models/lfm/`。

| 项目 | 实查结果 |
| --- | --- |
| 文件 | LFM2.5-1.2B-Instruct-Q4_K_M.gguf |
| 文件大小 | 730895168 bytes，与 OpenWhispr 注册值一致 |
| 实算 SHA-256 | `b1b3de114215d9507409a662a501a631095a479a419584e8a2ded6304b19b4f5`，与本项目官方固定下载清单一致 |
| 固定 HF revision | `8ed288026e23958ad9dfa92d53ed773a8eee7125` |
| 架构、层数、词表 | lfm2、16、65536 |
| BOS | id 1，`<\|startoftext\|>`，add_bos_token=true |
| EOS | id 7，`<\|im_end\|>` |
| pad | id 0，`<\|pad\|>` |
| GGUF 声明上下文 | 128000；原始模型卡与 OpenWhispr 注册表为 32768，官方 MLX 为 128K；当前实际8192在这些上限之内 |

GGUF 的 general.name 是转换来源的 snapshot hash，单凭这一命名不能认定它是 Base 或 Thinking。文件校验匹配固定官方下载，模板也符合 Instruct；目前没有错变体证据。

元数据保存于 `artifacts/lfm-gguf-metadata.json`。官方 tokenizer 和 generation_config 的 BOS/EOS/pad 与本地一致；generation_config 没有其他隐藏采样项。官方当前独立 chat_template 相比 GGUF 内置版本增加了工具、内容数组和 thinking 历史处理，当前普通 system+user 字符串没有使用这些功能。

### 实际服务模板与 BOS

诊断脚本 `artifacts/audit-lfm-template.mjs` 使用原上游 BASE_PROMPT 和测试文本“你好世界”，只请求 `/apply-template` 与 `/tokenize`；结果见 `artifacts/lfm-template-audit.json`。

- system 原文为 3613 UTF-8 bytes；模板中 system/user 顺序、原文、transcription 标签和 assistant generation 前缀均正确。
- `/apply-template` 返回的 prompt 与预期 ChatML 去掉 BOS 后逐字相同。
- 这不是缺 BOS：[llama.cpp b12359 common/chat.cpp 第1135行](https://github.com/ggml-org/llama.cpp/blob/b12359/common/chat.cpp#L1135) 在需要 tokenizer 自动补 BOS 时主动剥除文本 BOS。
- `/tokenize(add_special=false)` 为904 tokens，未含 BOS；`add_special=true` 为905 tokens，首 token 正是 id1，BOS 数量恰好1。

当前 GGUF 模板不读取 `enable_thinking`，所以给这个 Instruct 模型加 `chat_template_kwargs.enable_thinking=false` 不能修复英文输出。EOS 已注册，不应凭猜测加字符串停止条件以遮掩质量问题。

## 4. OpenTypeless 来源核对

[官网](https://www.opentypeless.com/en) 的 View on GitHub 链接实际跳转到 [tover0314-w/opentypeless](https://github.com/tover0314-w/opentypeless)，仓库也反向链接同一官网；没有发现更上游的不同原仓库证据。

本地 `.upstream-opentypeless` 固定版本为 1.1.64，commit 为 `f5ad60298f535e0fff716a749802138ee409dea7`。本项目与上游 `src-tauri/src/llm/prompt.rs` 的完整 SHA-256 均为：

`aaea72abe21480b00be121003504da930ca225c93098719e94e8c3dc8d617db1`

提示词源文件逐字一致。该项目当前684 stars，本次按用户明确指定继续保留它的提示词，而采样和运行时另参考超过1000 stars的项目。现有证据不能确定用户此前测试的是同一 release、同一场景选项或官网提示词库中的自定义模板；这不构成自行替换提示词的理由。

## 5. 速度和预热的具体区别

主流程现有对照记录 `artifacts/lfm-runtime-comparison.json` 已显示 CPU 到 Vulkan 明显提速，但同一原提示词下仍有内容错误。该记录验证加速，不构成中文整理验收通过。

OpenWhispr 的 [prewarmServer](https://github.com/OpenWhispr/openwhispr/blob/f178fa9fc359a44f43d3e2929dc560198e8addb9/src/helpers/modelManagerBridge.js#L997) 仅调用 serverManager.start；底层等待 `/health=200`，没有调用 inference。setKeepResident 控制是否在5分钟闲置后卸载。**源码中的 prewarm 指预加载，不是已完成一次 prompt prefill 或 token decode。**

如果本机首次 Vulkan 请求的着色器编译仍落在用户首段语音之后，可在模型加载后发送一条独立的 `max_tokens:1` 预热请求，system 用原始提示词，user 用固定测试 transcription，结果丢弃，不写历史、不粘贴。这是根据本机首次请求耗时增加的实现建议；实际用户请求的 messages 保持原样。预热请求需要被后续真实推理等待，避免首段语音与预热争用单个 slot。

## 6. 下一轮固定提示词的有限实验

以下是本轮提出的有限实验矩阵。后续主流程已用实际完整原生组装提示词实测，结果见下一节；这些配置没有修复本次关键中文案例。每组保持同一个原始 OpenTypeless system prompt 和 user 包装，不添加语言适配提示词。

| 组别 | 相对当前基准变化 | 来源或要验证的问题 |
| --- | --- | --- |
| A | 0.1 / top_k50 / repeat1.05，显式 top_p0.95 | 当前三项基准加明确服务默认值；已有记录未通过内容验收 |
| B | A 中仅将 top_p 改为0.1 | LiquidAI MLX 和 Unsloth 同模型的明确推荐 |
| C | A 中仅将 temperature 改为0 | OpenWhispr 默认整理路径采用确定性生成；验证采样影响 |
| D | C 中仅将 repeat_penalty 改为1.0 | 分离重复惩罚对忠实抄写的影响；属于诊断假设，不是上游 LFM 推荐 |

对照时固定 seed，并用 `cache_prompt:false` 隔离缓存差异；实际性能测试则单独保留缓存，因为服务默认可复用长系统提示词。必须区分 total latency、prompt_ms 和 predicted_ms。推理框架文档说明，缓存批大小差异也可能导致非逐位一致，因此单次输出不能证明参数组合稳定。

若这几组仍不能保持原文语言、数字和意图，应把“原提示词+指定小模型的内容质量尚未通过”作为真实验收结果。配置、模板正确并不保证小模型遵循复杂整理提示词；不能通过添加用户未授权提示词、隐藏回退或改写验收标准来把问题标为完成。

## 7. 完整提示词复测与已知缺陷的证据边界

主流程已使用实际完整原生 system（5012字符）复测，messages SHA-256 为 `214071a83c5163e828ea10a15c301f9a1ebe243c506c804ae280198769bde1a8`。`artifacts/preserved-prompt-parameters.json` 记录官方基准、top_p=0.1、temperature=0、repeat_penalty=1.0、OpenWhispr 默认0.7等对照，关键文本仍被改成英文并把“开饭”解释成 meeting。不能再以“只测了 BASE，没有完整组装”解释这一失败。

另将完整请求中的内置 Clean 风格段分别替换为原源码逐字的 Minimal、Structured 段，其余消息和采样不变，用 GPU 非流式各生成一次。两组分别约295ms和137ms，仍输出英文并将“开饭”改成 meeting。证据为 `artifacts/lfm-builtin-style-diagnostic.json`；生产风格未修改。现有四种内置风格是 minimal、clean、structured、professional，源码没有所谓 verbatim/light 风格。

本轮限定检查了 LiquidAI 原始模型和 GGUF 官方讨论、llama.cpp 中 LFM2.5 的近期35条 issue、25条 LFM2 相关提交，以及下列相关缺陷全文和维护者回复。未找到能直接归因当前单序列、约1355 prompt tokens、CPU与Vulkan都出现同样内容错误的已确认缺陷或必要运行时参数。

| 上游记录 | 核查结果 | 对本次问题的解释力 |
| --- | --- | --- |
| [#29002 批处理输出差异](https://github.com/ggml-org/llama.cpp/issues/29002) | issue 使用同 SHA 的1.2B Q4_K_M；但10月29日维护者指出提前截断来自复现程序索引错误。修正后剩余差异随精度提高缩小，F32在其350M测试中完全一致 | 不能将标题当作已确认状态污染；其4序列条件也不同于本项目 parallel=1 |
| [#30666 checkpoint 恢复修复](https://github.com/ggml-org/llama.cpp/pull/30666) | 10月19日已合并。b12359 的 [server-context.cpp 第4329行](https://github.com/ggml-org/llama.cpp/blob/b12359/tools/server/server-context.cpp#L4329) 已包含 `cur.n_tokens > n_prefix` 校验 | 当前版本已有修复；第一条无缓存请求也错误，不支持直接归因旧checkpoint问题 |
| [#27606 长上下文重复P](https://github.com/ggml-org/llama.cpp/issues/27606) | 8B MoE、约44K prompt，症状为重复字符 | 模型结构、长度与症状均不同，不能据此套参数 |
| [#20245 工具调用解析](https://github.com/ggml-org/llama.cpp/issues/20245) | Q8_0也有工具解析回归，后来修复 | 本次普通文本整理没有 tools，升级精度不能自动修复解析问题 |
| [官方 GGUF discussion/3](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-GGUF/discussions/3) | 旧 Ollama 加载时报缺 output_norm，官方确认是运行时兼容问题 | 当前模型成功加载并生成，故不对应此加载故障 |
| [官方原始模型 discussion/7](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct/discussions/7) | 数据抽取幻觉发帖者后来确认重复惩罚过高，降到官方参数后大幅改善 | 本项目官方1.05与1.0都已对照，不能据此宣布已修复或重复调同一参数 |

更高精度具有诊断价值，但没有找到“该1.2B的Q4_K_M会把这类中文整理转为英文，而Q8/F16能修复”的一手证据。LiquidAI 的 [QAD 官方评估](https://huggingface.co/blog/LiquidAI/qad) 确认量化会影响一般基准表现，BF16作为同格式上限；其1.2B QAD Q4_0与Q4_K_M平均质量相当，不能把QAD称为当前中文问题的已证实修复。**精度对照属于待验证假设，不是当前根因结论。**

### 固定 revision 的高精度诊断文件与下载探测

已读取同一官方仓库固定 revision `8ed288026e23958ad9dfa92d53ed773a8eee7125` 的 LFS 元数据，保存于 `artifacts/lfm-high-precision-metadata.json`。

| 文件 | bytes | SHA-256 |
| --- | ---: | --- |
| LFM2.5-1.2B-Instruct-F16.gguf | 2343326528 | `1e1d8a5ca01c0f1ee51a6fd729c80efd626f54812a1241358bea20824fea790d` |
| LFM2.5-1.2B-Instruct-Q8_0.gguf | 1246253888 | `f6b981dcb86917fa463f78a362320bd5e2dc45445df147287eedb85e5a30d26a` |

经授权只选择F16进行下载前测速，8路Range共64MiB，官方HF与hf-mirror分别尝试。响应支持206与正确Content-Range，但两轮各30秒后超时；最终8个不完整分块合计16193918 bytes，没有完成任何一个8MiB分块。按本次整体吞吐线性估计约两小时量级，不能满足“五分钟以内完成”的条件，因此停止；没有启动完整下载，没有改变默认模型。完整最终分块记录见 `artifacts/lfm-f16-download-probe.json`，诊断脚本为 `artifacts/download-lfm-f16-diagnostic.mjs`。本轮没有高精度回答对照结果。
