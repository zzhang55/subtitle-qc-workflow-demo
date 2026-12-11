# 短剧字幕助手

一个面向中文短剧内容的字幕处理工作流：从视频或音频中提取台词，结合剧本进行受约束的纠错，再按横屏或竖屏的阅读规则输出最终字幕 Markdown。

## 功能

- 检查音视频文件是否包含音频流；
- 将音频标准化为适合 ASR 的格式；
- 调用火山引擎 ASR 生成原始转录稿；
- 使用剧本作为上下文，辅助修正同音词、人名、地名、称呼和明显乱码；
- 将阿拉伯数字转换为中文数字；
- 移除字幕中的标点符号；
- 按横竖屏限制进行自然断句；
- 默认只交付一份最终字幕文件。

## 处理原则

剧本用于理解上下文，不是台词的替代来源。

- 可以修正高置信度的识别错误；
- 不能为了贴合剧本而新增视频中未说出的内容；
- 不能删除视频中真实出现、但剧本中没有的台词；
- 听不清的内容应标记为 [听不清]，或交由人工确认；
- 原始转录、纠错和排版是三个独立阶段，便于追溯问题来源。

## 工作流

    视频 / 音频
      ↓
    媒体检查
      ↓
    音频标准化（16 kHz 单声道 MP3）
      ↓
    火山引擎 ASR
      ↓
    原始转录稿
      ↓
    剧本辅助纠错
      ↓
    横屏 / 竖屏字幕排版
      ↓
    <视频名>_subtitles_final.md

## 项目结构

    .
    ├── SKILL.md
    ├── agents/
    │   └── openai.yaml
    ├── references/
    │   └── asr-options.md
    └── scripts/
        ├── transcribe-volcengine.js
        └── format-subtitles.js

| 文件 | 说明 |
| --- | --- |
| SKILL.md | 工作流规则、纠错边界与交付约定 |
| scripts/transcribe-volcengine.js | 媒体检查、音频提取与火山引擎 ASR 调用 |
| scripts/format-subtitles.js | 文本清理、数字转换与字幕断句 |
| references/asr-options.md | ASR 方案和使用取舍 |

## 环境要求

- Node.js 18 或更高版本；
- FFmpeg 与 FFprobe，并已加入系统 PATH；
- 火山引擎 ASR API Key（仅在需要自动转录时）。

检查本地依赖：

    node --version
    ffmpeg -version
    ffprobe -version

## 配置

在项目根目录新建 .env：

    VOLCENGINE_API_KEY=your_api_key

也可以直接通过环境变量提供：

    VOLCENGINE_API_KEY=your_api_key node scripts/transcribe-volcengine.js input.mp4

.env 已被 .gitignore 忽略，不应提交到仓库。

## 使用方法

### 1. 生成原始转录稿

    node scripts/transcribe-volcengine.js "path/to/video.mp4" ".subtitle_tmp"

脚本会：

1. 验证文件存在，并确认存在音频流；
2. 使用 FFmpeg 提取 16 kHz、单声道 MP3；
3. 调用火山引擎 ASR；
4. 输出 <视频名>_raw_transcript.md；
5. 删除临时音频文件。

### 2. 校正转录稿

将原始转录稿与剧本一同交给支持本项目 SKILL.md 的 Agent，或按以下规则人工校正：

- 修正明显同音词、角色名、地名和称呼错误；
- 保留真实语气词和口语表达；
- 对无法确定的内容标记 [听不清]；
- 输出 <视频名>_corrected_transcript.md。

### 3. 生成最终字幕稿

竖屏模式：每行最多 9 个字。

    node scripts/format-subtitles.js ".subtitle_tmp/episode_01_corrected_transcript.md" "episode_01_subtitles_final.md" --mode vertical

横屏模式：每行最多 19 个字。

    node scripts/format-subtitles.js ".subtitle_tmp/episode_01_corrected_transcript.md" "episode_01_subtitles_final.md" --mode landscape

可通过 --max-chars 覆盖默认上限：

    node scripts/format-subtitles.js input.md output.md --mode vertical --max-chars 10

## 字幕格式规则

### 竖屏

- 每行最多 9 个中文字；
- 优先在语义停顿、称呼后或短句结束处换行；
- 不拆开人名、称呼或固定表达。

输入：

    您处理的那个十亿元合同案，我们导师在课上讲过。

输出：

    您处理的那个
    十亿元合同案

    我们导师
    在课上讲过

### 横屏

- 每行最多 19 个中文字；
- 使用同一套文本清理规则，但减少不必要的换行。

输出：

    您处理的那个十亿元合同案

    我们导师在课上讲过

## 实现说明

### 转录

transcribe-volcengine.js 使用 Node.js 标准库和 FFmpeg：

- 通过 ffprobe 检查音频流和时长；
- 通过 ffmpeg 转码为单声道 16 kHz MP3；
- 将音频以 Base64 形式发送到火山引擎极速版 ASR；
- 优先读取环境变量中的 VOLCENGINE_API_KEY，其次读取项目根目录 .env；
- 转录完成后删除临时音频。

### 格式化

format-subtitles.js 会：

- 去除中英文标点与空白；
- 将连续阿拉伯数字转换为中文数字；
- 根据横竖屏模式选择字符上限；
- 基于词表与边界评分选择更自然的断点；
- 输出 UTF-8 编码的 Markdown 文本。

## 限制

- 不生成时间轴，因此不输出 SRT、ASS 或 WebVTT；
- 不负责字幕烧录、剪辑或视频导出；
- 不包含说话人分离和词级时间戳；
- ASR 输出需要人工复核，尤其是噪声、多说话人、方言或专有名词较多的素材；
- 长视频需要留意第三方 ASR 的文件大小、时长和费用限制。

## 路线图

- [ ] 支持 SRT、ASS 和 WebVTT 导出
- [ ] 接入句子级或词级时间戳
- [ ] 增加低置信度内容的人工确认流程
- [ ] 增加专有名词词典配置
- [ ] 增加断句和数字转换的自动化测试
- [ ] 增加 API 超时、重试与文件大小校验

## 安全与隐私

- 不要提交 .env、API Key 或任何访问令牌；
- 真实视频、音频和剧本可能包含个人或业务敏感信息；
- 在上传素材至第三方 ASR 服务前，请确认拥有处理授权，并遵守适用的数据与隐私要求。

## License

本项目暂未附带许可证。
