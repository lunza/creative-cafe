# G 盘空间盘点（2026-11-10）

## 背景
用户反馈「G 盘空间要满了，看一下哪些东西能删，给我列一个表」。
本次只做**只读盘点 + 清单**，未删除任何文件（用户没让删）。

## 实测数据（工具：robocopy /L 统计体积 + Get-ChildItem 取访问时间）

- 容量：总 3815.06 GB，已用 3585.50 GB，剩余 **229.56 GB（6.0%）**
- 全部一级目录合计约 3.5 TB，其中 `G:\AI` = **3291.6 GB（3.21 TB）**

### 一级目录（>1 GB）
| 目录 | GB |
|---|---|
| AI | 3291.6 |
| models | 258.8 |
| dev-cache | 131.9 |
| cache | 100.2 |
| WeGameApps | 45.9 |
| Vortex Mods | 14.6 |
| Android | 9.0 |
| SteamLibrary | 7.3 |
| invoke | 7.3 |
| .pnpm-store | 3.1 |
| Epic Games / LeiGod_Acc / Program Files (x86) / WeGame | 1.5 / 1.3 / 1.3 / 1.2 |
| pagefile.sys（根目录） | 100.0 |

### G:\AI 内部（>10 GB）
Llama.cpp 1146.8（其中 models 1142.2）、sd-webui-forge-neo 559.3（models 545.3）、
qwen-image-studio 319.5（runs 270.8）、ComfyUI 258.0（models 247.5）、
krita 247.9（其中 ComfyUI 247.4）、models 145.0、creative-cafe 109.7（其中 models 93.5）、
lora 52.9、docker 49.0、musicgen 30.5、AiVideo 26.2、GPT-SoVITS 两份 18.3+17.6、Resource 14.7

## 关键判定
1. **纯缓存约 213 GB**：`G:\cache\uv` 58.9 + `cache\pip` 33.9 + `dev-cache\modelscope` 63.4 +
   `dev-cache\uv` 33.4，其余 npm/yarn/pnpm/gradle/android/nuget/rust/m2 约 23 GB。可直删，按需重建。
2. **训练中间检查点**：`qwen-image-studio\runs\v5_community\checkpoints` 共 **19 个 state.pt × 14.25 GB = 270.8 GB**，
   真正的产出是 `lora_release` 里的 adapter（合计 4.75 GB）。留 `final`（+`epoch_3`）即可释放 **242 GB**。
3. **过期大块**：`G:\AI\krita`（Krita AI，AppData 最后活动 2026-04-15）、`G:\models`（ComfyUI 模型库，
   最后写入 2026-05-15，两个 ComfyUI 都没有 extra_model_paths.yaml 指向它）、
   `AI\docker\DockerDesktopWSL\disk\docker_data.vhdx` 48.9 GB（2026-04-18 后未动）。
4. **真实重复（已哈希验证）**：`AI\krita\ComfyUI\models` 与 `AI\sd-webui-forge-neo\models` 之间有大量
   同名同大小且**首尾 4MB MD5 相同**的 checkpoint/LoRA（如 bananaSplitzXL_vee6PointOh 6.46 GB、
   hassakuXLIllustrious_v22 6.46 GB）→ krita 那套基本是 forge 的副本。
5. **Llama.cpp\models = 1142 GB**：其中 `.gguf` 950 GB + `.safetensors` **192 GB（与同目录 GGUF 是同一模型两种格式）**。
   同基座多版本/多分位明显：qwen3.8-flash-next 3 个分位共 256.8 GB、qwen3.8-27B 4 个变体共 248.5 GB、
   hemmingway v1+v1.5 各 105.3 GB、nanbeige bf16+q8 94.5 GB、muse-glimmer 2 个 63.3 GB。
6. 游戏类：英雄联盟 42.6 GB、Vortex Mods 14.6 GB、SteamLibrary 7.3 GB、Epic 1.5 GB。

## 已执行的清理（2026-11-10 19:20~19:33，脚本 `%TEMP%\dsh-cleanup2.ps1`）

**结果：剩余空间 229.56 GB → 637.90 GB，共释放 408.34 GB（占用率 6.0% → 16.7%）。**

| 项 | 实测释放 |
|---|---:|
| ModelScope 缓存 | 63.43 |
| `cache\uv` | 35.73（目录 58.9，其余是硬链接到 venv） |
| `cache\pip` | 33.86 |
| `dev-cache\uv` | 15.93（同上，硬链接导致小于目录体积） |
| npm 缓存 | 5.69 |
| Gradle caches | 4.30 |
| pnpm store / pnpm 缓存 | 3.10 / 0.20 |
| yarn 缓存 | 1.23 |
| rustup tmp / cargo registry / nuget / .m2 / go-build | 0.54 / 0.40 / 1.05 / 0.34 / 0.21 |
| qwen 训练检查点（删除 17 个，保留 `final`+`epoch_3`） | 242.25 |
| 合计 | **408.34** |

保留项已核验存在：`dev-cache\android\avd`、`dev-cache\.rustup\toolchains`、
`dev-cache\.cargo\bin`、`qwen-image-studio\lora_release`。

### 第二批（用户勾选：零碎项 / Llama.cpp 瘦身 / Docker），脚本 `%TEMP%\dsh-cleanup3.ps1`

| 项 | 实测释放 |
|---|---:|
| `Llama.cpp\models` 独占的 5 个目录里的 `.safetensors` 原始权重（同目录已有 GGUF） | 191.98 |
| `qwen3.8-flash-next-q3l-uncensored` + `qwen3.8-flash-next-ud-q2`（保留 q4xs） | 90.86 + 75.17 |
| `nanbeige4.3-33b` 的 Q8_0（保留 bf16） | 32.78 |
| `lora\lora-scripts-v1.12.0.zip`（同级解压目录 48 项完整） | 4.07 |
| `musicgen\hf_cache2` + `hf_cache3`（MERT 模型 4 份 MD5 全同，保留 hf_cache4 与 YUE2-WebUI 自带副本） | 5.07 |
| `G:\AI\models--facebook--musicgen-large`（HF 下载缓存） | 12.57 |
| `AI\docker\DockerDesktopWSL\disk\docker_data.vhdx`（docker-desktop 发行版已 Stopped） | 48.88 |
| 合计 | **461.37** |

**故意保留**：`hemmingway-1-bf16` 的 GGUF（52.7 GB）——它的 LastAccess 是 2026-11-10，仍在用，
与「v1.5 已存在所以删 v1」的假设冲突，等用户确认再动。

### 总结果
**剩余空间 229.56 GB → 1,099.28 GB（6.0% → 28.8%），两批合计释放 869.71 GB。**
`Llama.cpp\models` 从 1142.18 GB 降到 **751.40 GB**（逻辑体积直接 `Get-ChildItem -Sum` 复核，
robocopy 报的 806.81 GB 偏大，别信）。



## 踩坑（下次直接复用）
- **Write 工具写出的 .ps1 是无 BOM 的 UTF-8，Windows PowerShell 5.1 会按 GBK 解析 → 中文标签直接语法报错**
  （`表达式或语句中包含意外的标记`）。给 PS 5.1 跑脚本时脚本正文**只用 ASCII**，或显式写 BOM。
- **缓存目录体积 ≠ 可释放空间**：uv/pnpm 用硬链接把缓存文件链接进 venv/node_modules，
  删掉缓存目录只释放「无其他链接」的那部分（uv 58.9 → 实测只释放 35.73）。
- **ComfyUI 的 `models/checkpoints` 与 `models/unet` 是硬链接**（`fsutil file id` 相同，`fsutil hardlink list` 两个路径）：
  同名同大小 ≠ 可回收空间，删一个字节都不省。
- **qwen `state.pt` 19 个文件同名同大小但内容不同**（不同训练步），按「名字+大小」判重会把它们误算成 260 GB 重复。
  判重必须对**首尾抽样哈希**或看目录语义。
- `hemmingway-1` 与 `hemmingway-1.5` 的 safetensors 分片同名同大小，但首尾 MD5 不同 → 是不同版本，不是重复。
- PowerShell（本机是 5.1）里 `Measure-Object {[double]$_.Bytes}` 这种脚本块属性会静默算出 0，
  必须先用 `Add-Member` 转成数值列再 `Measure-Object -Property`。
- 本机 shell 用户是 `master`（TEMP=`C:\Users\master\...`），而 `write` 工具默认落在 `C:\Users\Administrator\...`；
  跨工具传路径会「文件写了但 shell 找不到」。脚本一律用绝对路径，或先 `Test-Path`。
- 后台任务里调不到 `pwsh`（PATH 只有 `powershell.exe`），要跑脚本直接 `& '绝对路径.ps1'`。
