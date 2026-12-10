# SDXL 角色一致性方案

> 适用项目：creative-cafe（Electron + React 的 AI 角色卡创作应用，绘图后端为本地 Forge Neo）
> 文档版本：v1.0 · 2026-10-30
> 事实源：本机 Forge Neo（`G:\AI\sd-webui-forge-neo`，`http://localhost:7860`）、
> `src/main/services/sdGenerationService.ts`、`src/main/services/sdxlConsistencyService.ts`、
> `src/shared/utils/sdxlPromptSpec.ts`、`.trae/specs/implement-sdxl-character-consistency-pipeline/spec.md`
> 证据等级：**实测**（本机探针 / 源码核验，2026-10-30）、**社区共识**（公开教程与工作流文章）、**论文**（arXiv / NeurIPS）

---

## 1. 摘要与结论

### 1.1 一句话结论

在「兽人 / 拟人角色 + Illustrious/Noobai 系 SDXL 动漫底模 + 本机仅有 SD1.5 条件模型」这三重约束下，
可靠的角色一致性只有一条主线：

**图像条件（IP-Adapter Plus SDXL，需先下载模型）+ 固定 seed/构图 + 特征 tag 排序加权 + （长期）角色 LoRA**。

所有依赖 InsightFace 人脸检测的方案（InstantID / IP-Adapter FaceID / PuLID）对兽脸**直接失效**，
不是"调参能救"的问题，必须从方案里排除。

### 1.2 现状基线（2026-10-30 实测 + 代码定位）

| 项目 | 现状 | 证据 |
|---|---|---|
| 立绘 / 一般图像 / 三视图 | 纯 `txt2img`，请求体只有 prompt，**无任何图像条件** | `sdGenerationService.ts:1610` `generateTxt2Img`，请求体 `:1666-1692` |
| 表情 | `img2img`，只传 `init_images` + prompt，**不传 seed、不支持 mask** | `generateExpression` `:1211`；`executeImg2ImgPass` 请求体 `:1416-1442` |
| 角色一致性手段 | 仅 `{traits}` 文本 tag + LoRA | `applyTraitsAndLora`（`:951`） |
| ADetailer | 仅 img2img 路径挂载，且是**整体赋值** `alwayson_scripts` | `:1521-1525`；txt2img 路径无 ADetailer |
| Forge 条件能力 | `/sdapi/v1/script-info` 含 `controlnet`、`adetailer`、`soft inpainting`、`imagestitch integrated`、`multidiffusion integrated` | 2026-10-30 实测 |
| IP-Adapter 端点 | `/sdapi/v1/ipadapter/models` → **404**；IP-Adapter 是 ControlNet 的一个 control_type | 实测 |
| 可用条件模型 | `IP-Adapter` model_list = `["None","ip-adapter-plus_sd15"]`；`Depth` = `["None","control_v11f1p_sd15_depth_fp16"]`；`OpenPose` = `["None","control_v11p_sd15_openpose_fp16"]`；`Instant-ID` 只有 `None` | `/controlnet/control_types` 实测 |
| 目录实证 | `models/ControlNet/` 仅 3 个文件：`control_v11f1p_sd15_depth_fp16.safetensors`、`control_v11p_sd15_openpose_fp16.safetensors`、`ip-adapter-plus_sd15.safetensors` | 本机目录列举 |
| 底模 | 全为 Illustrious / Noobai / Furry 系动漫模型（`Furry/rinAnim8drawIllustriousXL_v30`、`Cartoon/mistoonAnime_v10Noobai`、`Furry/molKeunMix_*`、`Anima/novaFurryAM_v20` 等） | `models/Stable-diffusion` 目录 + Forge `config.json` |
| 结论 | **SDXL 变体条件模型全部缺失**；强挂 SD1.5 模型会报错或出废图 | 实测 |

### 1.3 可靠性分级

**P0 — 大量实测 / 可立即落地（无需新模型即可用的标"现状可用"）**

| # | 手段 | 适用条件 | 关键参数 | 证据等级 | 本机可用性 |
|---|---|---|---|---|---|
| P0-1 | 固定 seed + 固定分辨率/采样器/CLIP skip | 全部 SDXL 场景 | `seed` 固定；`832×1216`/`1024×1024`；`DPM++ 3M SDE` + `Karras`；CLIP skip 2 | **实测**（项目注释记录"seed 影响甚远"）+ 社区共识 | 现状可用（txt2img）；img2img 需补 `seed` 字段 |
| P0-2 | 特征 tag 排序 + 核心特征加权 | 全部场景 | 顺序固定；核心 `(tag:1.15~1.3)`；无图像条件时可到 1.5 | **实测**（`sdxlPromptSpec.ts` 已实现）+ 社区共识 | 现状可用（`{traits}` 已支持权重语法） |
| P0-3 | IP-Adapter Plus SDXL（CLIP-ViT-H 图像嵌入） | 近景/半身/全身/三视图参考图生成 | 近景 0.75~0.85、半身 0.7~0.8、全身 0.55~0.7；`start 0~0.2`、`end 0.8~1.0` | **社区共识** + 实测探针（能力存在、模型缺失） | 需下载 SDXL IPA 模型 + CLIP-ViT-H |
| P0-4 | img2img 低降噪二次编辑 | 改表情 / 换装 / 微调 | 微调 0.3~0.4；换装/改姿态 0.45~0.6；>0.6 会换脸 | **实测**（表情链路已在用）+ 社区共识 | 现状可用（需补 seed/mask） |
| P0-5 | mask 局部重绘 + Soft Inpainting | 只改局部（表情、配饰、衣物局部） | `inpaint_full_res=true`、`padding 32~64`、`mask_blur 8~12`、`inpainting_mask_invert=0` | **实测**（Forge 脚本存在、字段已核验）+ 社区共识 | 需在 `executeImg2ImgPass` 增加 mask 参数 |
| P0-6 | ADetailer + YOLO-World 兽脸检测 | 兽人/拟人面部修复 | `yolov8x-worldv2.pt` + `ad_model_classes="furry face, anthro head, animal head, kemono face"` | **实测**（项目已支持 `ad_model_classes`，`:1508-1519`） | img2img 可用；txt2img 需补 alwayson 注入 |
| P0-7 | 多参考图 IP-Adapter（多单元 concat/average） | 同一角色多角度参考 | 每个参考图一个 IPA 单元，单元权重按 1/N 递减或统一 0.5~0.65 | 社区共识 | 依赖 P0-3 模型 |

**P1 — 有条件，需要额外模型或训练**

| # | 手段 | 适用条件 | 关键参数 | 证据等级 | 本机可用性 |
|---|---|---|---|---|---|
| P1-1 | ControlNet SDXL `canny` / `depth` / `scribble` / `lineart_anime` | 锁轮廓 / 锁体态 / 锁线稿 | `weight 0.35~0.6`、`guidance_end 0.6~0.8`、`pixel_perfect=true` | 社区共识 | 需下载 SDXL 变体（本机无） |
| P1-2 | 角色专属 LoRA | 长期、跨项目复用 | rank 8~16、LR 1e-4~5e-5、15~25 epoch | 社区共识 + 实测经验 | 需外部训练（kohya / sd-scripts） |
| P1-3 | IP-Adapter FaceID Plus v2 / InstantID / PuLID | **仅人脸角色** | 依赖 InsightFace `antelopev2` / `buffalo_l` | **论文**（InstantID、PuLID）+ 社区共识 | 对本项目兽人角色**不可用** |
| P1-4 | ADetailer 独立参数组（步数/CFG/采样器） | 面部精细修复 | `ad_steps 30`、`ad_cfg 5.0`、`ad_inpaint 1024` | **实测**（项目默认值） | 现状可用 |

**P2 — 理论 / 未落地 / 本项目明确排除**

| # | 手段 | 排除原因 |
|---|---|---|
| P2-1 | 纯文本"角色 DNA"编码、无训练身份蒸馏 | 无公开可靠实现；文本信息量不足以锁五官，论文级方案未产品化 |
| P2-2 | 社区未公开权重的私有管线 | 不可复现、不可审计，无法作为交付依赖 |
| P2-3 | ComfyUI 专属节点工作流（IPAdapter Plus、FaceID、PuLID 自定义节点） | 本项目只对接 Forge WebUI API，**不引入第二套推理栈** |
| P2-4 | InsightFace 系方案用于兽人 | 兽脸/吻部检测不到，召回≈0，属方案级失效（见 §7.1） |
| P2-5 | 自动人脸/兽脸相似度打分 | 无可靠兽人 face embedding；验收改用固定 seed 人工评分（§8） |

---

## 2. 场景 A：参考图生成（txt2img 出立绘 / 三视图 / 场景图）

### 2.1 目标

1. 用一张**已确认的角色图**（角色卡主图 / 已生成立绘 / 手动上传）作为图像条件，锁住五官、发型、服饰、画风。
2. 在同一 seed 下可重复生成同构图的立绘、三视图（front/side/back）与场景图。
3. 模型缺失时**不阻断出图**：自动降级为"固定 seed + 特征 tag"，并提示需下载的模型清单。

### 2.2 工具链

| 组件 | 在 Forge 中的形态 | 作用 | 本机状态 |
|---|---|---|---|
| ControlNet Integrated | 脚本名 `ControlNet`（`alwayson_scripts.ControlNet`） | 承载 IP-Adapter 单元与普通 ControlNet 单元 | 可用 |
| IP-Adapter | `sd_forge_ipadapter` 注册的 **control model**；在 `/controlnet/control_types` 中表现为 `IP-Adapter` control_type | CLIP 图像嵌入注入 UNet 交叉注意力 | 能力可用，**SDXL 模型缺失** |
| CLIP-ViT-H 图像编码器 | 预处理 module `CLIP-ViT-H (IPAdapter)` | 把参考图编码为 CLIP embedding | 首次使用时自动下载到 `models/ControlNetPreprocessor/CLIP-ViT-H-14.safetensors` |
| ADetailer（Neo） | 脚本名 `ADetailer`（`alwayson_scripts.ADetailer`） | 兽脸检测 + 局部重绘 | 可用，含 `yolov8x-worldv2.pt` |
| Hires.fix | txt2img 原生 `enable_hr` | 二次放大与细节修复 | 可用（img2img 不支持，见 `:1264-1269`） |
| Soft Inpainting | 脚本名 `Soft Inpainting`（AlwaysVisible，可 alwayson 传参） | mask 边缘软融合，消除接缝 | 可用 |

### 2.3 主参数表（可直接照抄）

| 景别 | 目标分辨率 | IP-Adapter weight | guidance_start | guidance_end | 可选 ControlNet | CFG | steps | ADetailer |
|---|---|---|---|---|---|---|---|---|
| 头像 / 近景 | `1024×1024` | **0.80~0.85** | 0.0 | 0.9~1.0 | 不挂（易锁死构图） | 5.5~6.5 | 28 | 兽脸 YOLO-World |
| 半身 | `832×1216` | **0.70~0.80** | 0.0~0.1 | 0.85~0.95 | `depth` 0.35~0.45 可选 | 5.5~6.5 | 28 | 兽脸 YOLO-World |
| 全身立绘 | `832×1216` 或 `768×1344` | **0.55~0.70** | 0.0~0.2 | 0.80~0.90 | `lineart_anime` / `canny` 0.35~0.5 | 5~6.5 | 28 | 兽脸 YOLO-World |
| 三视图（正/侧/背） | `1024×1024` | **0.55~0.62** | 0.0 | 0.80 | `depth` 0.45~0.55（锁体态） | 5~6 | 28 | 兽脸 YOLO-World |

补充规则：

- **分辨率必须贴着底模训练域**（Illustrious/Noobai 系以 1024 基准；`832×1216` 是 1024 的 0.8125 倍宽高比，安全）。越界（如 512×512 出全身）会显著拉低一致性且放大五官。
- **采样器固定**：`DPM++ 3M SDE` + `Karras`（项目默认，`:502-503`）。改采样器等于改构图，A/B 时不可混用。
- **CLIP skip 固定 2**（`override_settings.CLIP_stop_at_last_layers=2`，项目默认 `:504`）。CLIP skip 改变文本条件层，与 IPA 并用时**不要中途改**，否则 tag 的生效强度会跳变。
- **固定 seed**：同一角色同一构图只用一个 seed；需要变体时以 `seed+1`、`seed+2` 递增，而不是随机。

### 2.4 weight_type 语义与"本机能否切换"

| weight_type | 语义 | 适用 | 副作用 |
|---|---|---|---|
| `linear` | 线性混合图像嵌入；身份信息最强 | **默认，用于锁脸/锁角色** | 权重 >0.85 会锁死姿势与构图 |
| `style transfer` | 只迁移风格统计量，弱化结构 | 统一画风（线稿感、上色习惯），不要求五官 | 单独用不足以锁角色 |
| `composition` | 保留构图/布局关系 | 复刻多角色站位、画面布局 | 易把参考图背景带进来 |
| `original` | 与训练时一致的原式注入（无归一化策略） | Forge Neo 的**唯一实际生效值** | 效果介于 linear 与 style transfer 之间 |

**本机实测结论（源码级）**：

- Forge Neo 的 IP-Adapter 由 `extensions-builtin/sd_forge_ipadapter/scripts/forge_ipadapter.py` 实现，其 CLIP-Vision 预处理器写死 `weight_type="original"`；
- `ControlNetUnit`（`lib_controlnet/external_code.py:154-176`）**没有** `ipadapter` 子对象字段，`from_dict()` 会丢弃未知键；
- 因此 `{"ipadapter": {"weight_type": "linear"}}` 在本机构造中**不生效**，`weight` 仍由单元顶层 `weight` 控制。

处置：本文所有参数以**顶层 `weight`** 为准；若后续升级 Forge 或改用 A1111 ControlNet 扩展/ComfyUI，再启用 `linear` / `style transfer` / `composition` 细分。

项目侧已按此结论落地：条件单元只输出 Forge 白名单字段，**不再输出** `weight_type` 与 `ipadapter` 子对象（核实结论见 §10.4）。

### 2.5 guidance 区间怎么用

| 参数 | 建议 | 原因 |
|---|---|---|
| `guidance_start` | `0.0~0.2` | 前段留给构图/姿态自由，避免参考图的姿势被整体复制 |
| `guidance_end` | `0.8~1.0` | 后段锁身份细节（五官、发色、服饰纹理）；全身取 0.8~0.85，近景取 0.9~1.0 |
| `control_mode` | `0`（Balanced） | IP-Adapter 不参与 prompt/control 权重仲裁；0 最稳 |
| `pixel_perfect` | `true` | 预处理分辨率自动对齐生成分辨率，避免参考图被二次缩放糊化 |
| `resize_mode` | `1`（Crop and Resize） | 保持比例裁切，防止拉伸变形 |
| `hr_option` | `Both`（默认） | IPA 在 Hires 第二遍继续生效，防止放大时身份被冲淡；若 VRAM/耗时吃紧可改 `Low res only` |

### 2.6 可选 ControlNet（P1，需 SDXL 模型）

| 预处理 module（Forge 精确名） | 推荐 SDXL 模型 | weight | guidance_end | 用途 |
|---|---|---|---|---|
| `canny` | `controlnet-canny-sdxl-1.0` | 0.35~0.5 | 0.6~0.75 | 锁外轮廓（服饰边线、发型剪影） |
| `depth_anything_v2` 或 `depth_midas` | `controlnet-depth-sdxl-1.0` | 0.4~0.55 | 0.65~0.8 | 锁体态/前后景关系（三视图必需） |
| `lineart_anime` | `xinsir-controlnet-scribble-sdxl-1.0`（线稿与 scribble 同族） | 0.4~0.6 | 0.6~0.8 | 锁线稿风格，适合动漫立绘 |
| `openpose_full` | SDXL OpenPose 模型（可选） | 0.3~0.45 | 0.5~0.7 | 复刻姿态；本项目兽人姿态建议少用（骨骼先验偏人类） |

硬规则：**module 与 model 必须属于同一 control_type**；`/controlnet/control_types` 里该分类的 `model_list` 没有 SDXL 变体时，**不要挂**（SD1.5 模型挂 SDXL 会报 shape/通道错误或直接出废图）。

### 2.7 Hires.fix 注意事项

1. `enable_hr` 只对 **txt2img** 有效；Forge 的 `StableDiffusionProcessingImg2Img` 没有该字段，img2img 传了也被静默忽略（项目已在 `:1264-1269` 处理，走 two-step）。
2. Hires 第二遍是**再一次去噪**，`denoising_strength` 是身份漂移的头号来源。挂 IPA 时建议 **0.35~0.45**（项目默认 0.55 偏激进，`:1716`）。
3. `hr_cfg` 必须显式给（Forge Neo 默认 1.0 = 不使用负提示，细节会糊）。建议 **4.5~5.0**（项目默认 5.0，`:1721`）。
4. `hr_additional_modules` 必须写 `["Use same choices"]`，否则 Forge 会加载 `None` 模块导致报错（项目已修，`:1731-1732`）。
5. 放大器建议 `4x-AnimeSharp`（动漫线稿保真），`hr_scale 1.5~2.0`。放得越大，IPA 越需要在第二遍保持（`hr_option: "Both"`）。
6. 若 Hires 后仍换脸：先降 `denoising_strength` 到 0.35，再考虑把 `hr_option` 改 `High res only` 并提高 IPA 到 0.85。

### 2.8 ADetailer 参数（兽脸专用）

| 字段 | 值 | 说明 |
|---|---|---|
| `ad_model` | `yolov8x-worldv2.pt` | 只有 YOLO-World 系列才消费 `ad_model_classes`（文件名含 `world`） |
| `ad_model_classes` | `furry face, anthro head, animal head, kemono face` | 逗号分隔零样本检测类别；空 = COCO 80 类（对兽脸召回≈0） |
| `ad_confidence` | `0.25~0.35` | 太低误检背景，太高漏检侧脸 |
| `ad_denoising_strength` | `0.3~0.4` | 超过 0.5 会把脸重画成另一个人（项目默认 0.3，`:587`） |
| `ad_mask_blur` | `8` | 边缘融合（项目默认 8，`:588`） |
| `ad_dilate_erode` | `8` | 膨胀覆盖完整吻部/耳朵 |
| `ad_inpaint_only_masked` | `true` | 只修检测框内 |
| `ad_inpaint_only_masked_padding` | `32` | 给耳朵/下巴留余量 |
| `ad_use_inpaint_width_height` | `true` + `1024×1024` | 面部在 1024 下重绘，细节才够（项目默认 `:592-593`） |
| `ad_use_steps` / `ad_steps` | `true` / `30` | 面部多步更稳 |
| `ad_use_cfg_scale` / `ad_cfg_scale` | `true` / `5.0` | 强引导，减少"糊脸" |
| `ad_negative_prompt` | `deformed, bad face, cross-eyed, extra ears, human ears` | 兽人专用：抑制"冒出人耳/人鼻" |

> 注意：ADetailer 目前**只挂在 img2img**。场景 A 要在 txt2img 用兽脸修复，必须把 ADetailer 也写进 txt2img 的 `alwayson_scripts`（见 §10.3）。

### 2.9 可直接复制的 Forge 请求（场景 A：近景 / 半身）

```json
{
  "prompt": "1girl, solo, (furry:1.15), (dog girl:1.2), white fur, (blue eyes:1.2), long silver hair, hair ribbon, school uniform, sailor collar, slender, looking at viewer, upper body, simple background, high quality, best quality, masterpiece",
  "negative_prompt": "lowres, bad anatomy, bad hands, extra fingers, missing fingers, extra digits, deformed, mutated, worst quality, low quality, normal quality, jpeg artifacts, blurry, watermark, text, signature, extra limbs, duplicated, multiple girls, 2girls, 3girls",
  "steps": 28,
  "cfg_scale": 6.0,
  "width": 832,
  "height": 1216,
  "sampler_name": "DPM++ 3M SDE",
  "scheduler": "Karras",
  "seed": 20261030,
  "batch_size": 1,
  "n_iter": 1,
  "override_settings": {
    "CLIP_stop_at_last_layers": 2,
    "sd_vae_encode_method": "Full",
    "sd_vae_decode_method": "Full"
  },
  "alwayson_scripts": {
    "ControlNet": {
      "args": [
        {
          "enabled": true,
          "image": "<参考图裸 base64，不带 data:image/...;base64, 前缀>",
          "module": "CLIP-ViT-H (IPAdapter)",
          "model": "ip-adapter-plus_sdxl_vit-h",
          "weight": 0.78,
          "guidance_start": 0.0,
          "guidance_end": 0.9,
          "pixel_perfect": true,
          "resize_mode": 1,
          "control_mode": 0,
          "hr_option": "Both",
          "save_detected_map": false
        }
      ]
    },
    "ADetailer": {
      "args": [
        true,
        {
          "ad_model": "yolov8x-worldv2.pt",
          "ad_model_classes": "furry face, anthro head, animal head, kemono face",
          "ad_prompt": "1girl, solo, furry, white fur, blue eyes, detailed face",
          "ad_negative_prompt": "deformed, bad face, cross-eyed, extra ears, human ears",
          "ad_confidence": 0.3,
          "ad_denoising_strength": 0.35,
          "ad_mask_blur": 8,
          "ad_dilate_erode": 8,
          "ad_inpaint_only_masked": true,
          "ad_inpaint_only_masked_padding": 32,
          "ad_use_inpaint_width_height": true,
          "ad_inpaint_width": 1024,
          "ad_inpaint_height": 1024,
          "ad_use_steps": true,
          "ad_steps": 30,
          "ad_use_cfg_scale": true,
          "ad_cfg_scale": 5.0
        }
      ]
    }
  }
}
```

要点说明（照抄时别改）：

- `model` 用 `/controlnet/control_types` 的 `model_list` 值，**不带 `.safetensors` 后缀**；本机 SDXL 下载后应显示为 `ip-adapter-plus_sdxl_vit-h`。
- `module` 必须是 `CLIP-ViT-H (IPAdapter)`（vit-h 模型配套）；若用 bigG 版镜像则换 `CLIP-ViT-bigG (IPAdapter)`。
- `args` 是**单元数组**：`args[0]` 是第一个单元，多单元就追加元素；不要写成 `[[unit]]`。
- `image` 必须是**裸 base64**；`api.decode_base64_to_image` 不接受 data URI 前缀。
- `ADetailer` 与 `ControlNet` 是同级键，**并行不覆盖**。项目现状是 `requestBody.alwayson_scripts = { ADetailer }`（整体赋值），必须先改成按键合并。
- 全身上身场景把 `weight` 降到 0.62~0.68、`guidance_end` 降到 0.85，并追加第二个单元（`depth_anything_v2`，SDXL depth 模型）。

三视图追加单元示例（放在同一 `args` 数组里，作为第 2 个元素）：

```json
{
  "enabled": true,
  "image": "<同一参考图裸 base64>",
  "module": "depth_anything_v2",
  "model": "controlnet-depth-sdxl-1.0",
  "weight": 0.5,
  "guidance_start": 0.0,
  "guidance_end": 0.75,
  "pixel_perfect": true,
  "resize_mode": 1,
  "control_mode": 0
}
```

### 2.10 操作流程（每次生成前自查）

1. 确认当前 checkpoint 是目标 SDXL 动漫底模（`GET /sdapi/v1/options` → `sd_model_checkpoint`）。
2. 确认 `GET /controlnet/model_list` 里存在 `ip-adapter-plus_sdxl_vit-h`；否则走降级路径（固定 seed + 特征 tag）。
3. 参考图选**正面、清晰、角色占比 ≥40%** 的图；不要用三视图拼图或多人图。
4. 固定 seed → 先跑 `cfg 6.0 / weight 0.78` 基线 3 张，再按 §8 评分。
5. 需要变体时只动一个变量（权重、guidance_end 或 seed），一次一变量。

---

## 3. 场景 B：二次编辑（img2img 改表情 / 换装 / 局部重绘）

### 3.1 denoise 分档（硬边界）

| 目标 | denoising_strength | 表现 | 备注 |
|---|---|---|---|
| 微调（表情、眼神、轻微光影） | **0.30~0.40** | 五官与服饰结构基本不动 | 低于 0.3 基本"改不动"，只会多噪点 |
| 换装 / 改姿态 / 换背景 | **0.45~0.60** | 结构可变，身份仍可辨 | 高于 0.6 开始"换脸/换人" |
| 局部重绘 | **0.55~0.75**（仅在 mask 内） | mask 外像素不变 | 必须配合 mask，否则等于整图重绘 |
| 整图重画（危险区） | **>0.60** | 身份漂移、服饰改写 | 本项目一致性场景应禁止默认落入此区间 |

### 3.2 与 IP-Adapter 的组合

| 编辑类型 | IPA weight | guidance_start | guidance_end | 说明 |
|---|---|---|---|---|
| 改表情（微调） | 0.60~0.70 | 0.0 | 0.85~0.9 | IPA 提供身份锚，denoise 0.35 提供表情自由度 |
| 换装（保留脸） | 0.55~0.65 | 0.1 | 0.8~0.85 | 让服饰 tag 有改写空间；IPA 过高会把旧衣服"贴回来" |
| 局部重绘 | 0.55~0.65 | 0.0 | 0.85 | 只在 mask 内重绘，IPA 防止新区域长成别人 |
| 换画风 | 0.35~0.5 + `style transfer`（若可用） | 0.0 | 0.7 | 本机 `weight_type` 写死 `original`，改用调低 weight 实现 |

### 3.3 mask 局部重绘参数

| 参数（API 字段） | 建议值 | 说明 |
|---|---|---|
| `mask` | 裸 base64，与 `init_images[0]` **同尺寸** | 白色=重绘区，黑色=保留区；尺寸不一致会被拉伸 |
| `inpainting_mask_invert` | `0` | 1 = 反转（黑=重绘），本项目固定 0 以免混淆 |
| `inpainting_fill` | **`1`（original）** | **必须显式传**。API 默认 `0`（fill）会把蒙版区域从原图内容剥离后再生成，蒙版覆盖面积大时（尤其全白）直接出近似全黑图；本项目已在 `sdGenerationService.ts` 固定 1（见 §7.12） |
| `inpaint_full_res` | `true` | 对应 UI 的 **"Inpaint only masked / 仅蒙版区域"**；字段名不是 `inpaint_only` |
| `inpaint_full_res_padding` | `32~64` | 给边缘留上下文；太小会接缝，太大会重画过多 |
| `mask_blur` | `8~12`（Soft Inpainting 时 12~16） | 像素级羽化，消除硬边 |
| `mask_blur` + Soft Inpainting | `power 1.0`、`scale 0.5`、`detail 4`、`mask_inf 0.3`、`diff_thresh 0.5`、`diff_contrast 2` | 官方默认 `(1,0.5,4,0,0.5,2)`；`mask_inf` 提到 0.2~0.4 更贴 mask |
| `initial_noise_multiplier` | `1.0` | 项目默认 1.0；调高会增加面部噪点 |
| `seed` | **与源图生成时同一 seed** | 项目 img2img 请求体当前**没有 seed 字段**，需补 |

**mask 外像素为什么能保留**：Forge 用 mask 做 latent 混合（`mask_blur` 高斯羽化 + `inpaint_full_res` 局部裁切重绘），mask 外区域直接沿用 `init_images` 的 latent；Soft Inpainting 再按"像素差异"做二次合成。所以**mask 画小了必然接缝**，画大了等于整图重绘。

### 3.4 可直接复制的 Forge 请求（场景 B：局部重绘 / 改表情）

```json
{
  "init_images": ["<源图裸 base64>"],
  "mask": "<mask 裸 base64，白=重绘，黑=保留>",
  "prompt": "1girl, solo, (furry:1.15), (dog girl:1.2), white fur, (blue eyes:1.2), long silver hair, school uniform, smile, open mouth, looking at viewer, upper body, high quality, best quality",
  "negative_prompt": "lowres, bad anatomy, bad hands, extra fingers, missing fingers, extra digits, deformed, mutated, worst quality, low quality, jpeg artifacts, blurry, watermark, text, signature, multiple girls, 2girls",
  "denoising_strength": 0.38,
  "seed": 20261030,
  "steps": 28,
  "cfg_scale": 5.5,
  "width": 832,
  "height": 1216,
  "sampler_name": "DPM++ 3M SDE",
  "scheduler": "Karras",
  "mask_blur": 10,
  "inpaint_full_res": true,
  "inpaint_full_res_padding": 48,
  "inpainting_mask_invert": 0,
  "inpainting_fill": 1,
  "initial_noise_multiplier": 1.0,
  "override_settings": {
    "CLIP_stop_at_last_layers": 2,
    "img2img_fix_steps": false
  },
  "alwayson_scripts": {
    "ControlNet": {
      "args": [
        {
          "enabled": true,
          "image": "<角色参考图裸 base64>",
          "module": "CLIP-ViT-H (IPAdapter)",
          "model": "ip-adapter-plus_sdxl_vit-h",
          "weight": 0.6,
          "guidance_start": 0.0,
          "guidance_end": 0.85,
          "pixel_perfect": true,
          "resize_mode": 1,
          "control_mode": 0,
          "hr_option": "Both"
        }
      ]
    },
    "ADetailer": {
      "args": [true, { "ad_model": "yolov8x-worldv2.pt", "ad_model_classes": "furry face, anthro head, animal head, kemono face", "ad_confidence": 0.3, "ad_denoising_strength": 0.3, "ad_mask_blur": 8, "ad_dilate_erode": 8, "ad_inpaint_only_masked": true, "ad_inpaint_only_masked_padding": 32 }]
    },
    "Soft Inpainting": {
      "args": [true, 1.0, 0.5, 4, 0.3, 0.5, 2]
    }
  }
}
```

要点：

- `Soft Inpainting` 的 `args` 顺序由脚本 `ui()` 固定为 `[enabled, mask_blend_power, mask_blend_scale, inpaint_detail_preservation, composite_mask_influence, composite_difference_threshold, composite_difference_contrast]`，默认 `(1, 0.5, 4, 0, 0.5, 2)`；本机源码：`soft_inpainting.py:449`、`:518-525`。
- img2img **不支持 Hires.fix**；高清用项目现有的 two-step（768 生成 → 1024 低降噪放大，`:1298-1323`），第二步 denoise 固定 0.35、steps 20（`TWO_STEP_SECOND_*`）。
- 若只改表情、不画 mask：denoise 取 0.35，并在 prompt 里显式替换表情 tag（`smile` → `crying`），不要堆叠旧表情。

### 3.5 编辑流程

1. 源图必须与目标分辨率同比例；项目 `calculateImg2ImgDimensions` 会按长边对齐并缩放（`:1344-1389`）。
2. 先"只换 tag、不动 mask"跑一张 0.35 基线；确认脸没变。
3. 需要局部改（衣物一角、配饰）才画 mask；mask 边缘离目标特征 ≥16px。
4. 每次编辑都回传 `seed` 并记录；下一次以本次 seed 为基准。
5. 换装场景把旧服饰 tag **删掉**而不是加权否定；负面词只写通用缺陷，不写"不要校服"（负向 tag 会反向强化形状）。

---

## 4. 长期方案：角色 LoRA 训练

### 4.1 数据集规范

| 项目 | 要求 | 原因 |
|---|---|---|
| 张数 | **20~40 张**（最低 15，超过 60 收益递减） | 少于 10 张只能记住姿势，学不到身份 |
| 角度覆盖 | 正脸 8~12、侧脸 6~8、半身 6~10、全身 4~6、背面 3~5 | LoRA 学的是"多视角不变特征"，缺角度必然崩侧面/背面 |
| 表情覆盖 | 中性为主，搭配 3~5 种表情 | 全笑脸会让 LoRA 把"笑"焊进身份 |
| 分辨率 | 长边 **1024**（短边 ≥768），统一比例桶（832×1216 / 1024×1024 / 1216×832） | 与 SDXL 训练域一致；极端比例会被裁切 |
| 背景 | 70% 干净/透明/纯色，30% 简单场景 | 全场景图会让 LoRA 记住背景 |
| 服饰 | 同一套主服饰占 60%+，其余为变体 | 服饰是身份的一部分；全变体等于没有服饰特征 |
| 质量 | 无 watermark、无文字、无多人、无重影、脸不糊 | 脏数据会被学成"角色特征" |
| 命名 | `角色名_序号_视角.png` | caption 与文件可追溯，便于复训 |

### 4.2 训练参数（kohya-ss / sd-scripts 基线）

| 参数 | 建议值 | 说明 |
|---|---|---|
| 底座 | 与推理同一底模（如 `rinAnim8drawIllustriousXL_v30`） | 跨底模训练会引入风格冲突 |
| network module | `networks.lora`（SDXL） | 不要混用 LoCon/LyCORIS 参数 |
| `network_dim`（rank） | **8~16** | 8 保泛化，16 保细节；>32 在 30 张数据上必过拟合 |
| `network_alpha` | rank 的一半（4~8） | alpha=rank 时等效缩放 1.0 |
| learning rate（UNet） | **1e-4**（数据少）~ **5e-5**（数据多/易过拟合） | 先 1e-4 跑 15 epoch 看曲线 |
| learning rate（TE） | 0 或 1e-5 | 文本编码器学习率过高会污染 tag 语义 |
| optimizer | `AdamW8bit` | 显存友好，SDXL 常用 |
| scheduler | `cosine_with_restarts` | 末段收敛更稳 |
| epoch | **15~25** | 每 5 epoch 存一次，事后挑最优 |
| batch size | 1~2（按显存） | 96GB 显存可到 4，但小数据 batch 大反而欠拟合 |
| `max_train_steps` | 按 epoch 换算，通常 800~1600 | 30 张 × 20 epoch ≈ 600 步，配 repeat=2 约 1200 |
| `gradient_checkpointing` | 开 | 省显存 |
| `mixed_precision` | `bf16` | Blackwell 优先 bf16 |
| `noise_offset` | 0.02~0.05 | 提升暗部/对比度稳定性 |
| `min_snr_gamma` | 5 | 稳定训练 |
| `save_precision` | `fp16` 或 `bf16` | 与推理精度一致 |

### 4.3 trigger word 与 caption

**trigger word 规则**：

- 用**无先验占位符**，不要用真实词：`@cf_<角色缩写>`、`zkxr_<name>`、`chr_<name>_sdxl`。
- 禁止用 `dog girl`、`furry` 这类底模强先验词做触发词——它们本身就会改画面，等于没训练。
- 触发词必须**每个 caption 都出现**，且只出现一次。

**caption 规则**：

| 做 | 不做 |
|---|---|
| 只写**画面可见**内容：物种、毛色、瞳色、发型、服饰、体态、视角 | 写性格、身份、背景故事、关系（"温柔""骑士""主角"） |
| 统一顺序（与 §5 一致）：`trigger, 1girl/1boy, species, face, hair, outfit, body, expression, camera` | 同一特征多写法（`white fur` + `white hair` + `silver fur`） |
| 用 Danbooru/e621 通用 tag（下划线可保留） | 长自然语言句子（SDXL 动漫底模不吃） |
| 每张图独立描述，差异只写差异 | 复制粘贴同一 caption（会让 LoRA 把差异当噪声） |
| 质量词全删（`masterpiece`/`best quality`） | 在 caption 里写 `masterpiece`（会被学成"永远加质量词"的捷径） |

### 4.4 过拟合识别

| 症状 | 判据 | 处理 |
|---|---|---|
| 只会复现训练图 | 任何 prompt 都输出训练集姿势/背景 | 降 epoch、降 rank，删重复角度图 |
| 身份"塑料化" | 脸变成固定模板，表情僵硬 | 降 LR 到 5e-5、降 `network_alpha` |
| 画风被带偏 | 底模原本的线稿/上色被训练图覆盖 | 减少训练图数量、提高 TE LR 0（不学文本）、混入底模风格图 |
| 服饰焊死 | 换装 tag 无效 | 数据里增加服饰变体；训练时 caption 明确写出服饰 |
| 多人/多视角复现 | 出图自带第二个人 | 训练集剔除多人图；caption 强制 `solo` |
| 权重敏感 | 0.8 正常、1.0 崩坏 | 使用 0.65~0.8；这属正常，不必重训 |

### 4.5 训练后与 IP-Adapter 的组合

顺序与权重（重要）：

1. **先 LoRA 后 IPA**：LoRA 提供细粒度身份，IPA 提供整体构图/画风锚。
2. LoRA 权重 **0.65~0.85**（触发词必须写）；IPA 权重从 0.78 **下调到 0.55~0.65**。
3. 特征 tag 权重回退到 **1.0~1.15**（LoRA 已在学这些特征，再加权会过饱和）。
4. 若出现"双脸叠加/五官错位"：先降 IPA 到 0.5，再降 LoRA 到 0.65。
5. 若出现"画风塑料、颜色发灰"：IPA 降到 0.45 或只在 `guidance_end 0.7` 前生效。
6. Hires 第二遍保持 IPA（`hr_option: "Both"`），LoRA tag 无需重复写入（prompt 已含）。

---

## 5. 提示词工程规范

### 5.1 特征固定顺序（单一真源）

顺序即权重衰减顺序，**前面的 tag 对身份影响最大**：

```
物种/数量 → 面部 → 发型发色 → 服饰 → 体态 → 表情 → 镜头 → 质量词
```

| 桶 | 放什么 | 示例 |
|---|---|---|
| 物种/数量 | `1girl`/`1boy`/`solo`、`furry`、`anthro`、`kemono`、`dog girl` | `1girl, solo, furry, dog girl` |
| 面部 | 瞳色、瞳形、吻部、鼻子、眉毛 | `blue eyes, slit pupils, short muzzle` |
| 发型发色 | 发长、发色、发型、兽耳 | `long silver hair, twintails, wolf ears` |
| 服饰 | 上装、下装、配饰、鞋袜 | `sailor collar, school uniform, red ribbon` |
| 体态 | 身高、体型、尾巴、肌肉 | `slender, bushy tail` |
| 表情 | 情绪 tag | `smile, open mouth, blush` |
| 镜头 | 景别/角度 | `upper body, looking at viewer, from above` |
| 质量词 | 只留 2~3 个 | `high quality, best quality, masterpiece` |

实现位置：`src/shared/utils/sdxlPromptSpec.ts` 的 `orderTraitsForConsistency` + `BUCKET_ORDER`，与本表逐字对应。

### 5.2 核心特征加权

| 特征类型 | 权重 | 说明 |
|---|---|---|
| 物种/身份（`furry`, `dog girl`） | **1.15~1.3** | 决定"是不是这个角色"，必须加权 |
| 面部（瞳色、吻部、独有标记） | **1.15~1.3**（无 IPA 可到 1.5） | 一致性评分的主观测点 |
| 发型/发色 | 1.1~1.2 | 容易漂移，轻度加权即可 |
| 服饰 | 1.05~1.15 | 加权过高会把旧衣服"焊"回去，妨碍换装 |
| 体态/表情/镜头 | 1.0 | 不加权 |
| 质量词 | 1.0（且只留 2~3 个） | 堆砌会挤占 token 且抬高 CFG 等效强度 |

格式：`(tag:1.25)`，冒号两侧**无空格**；权重不要写成 `(tag: 1.25)`。

### 5.3 与 IP-Adapter 权重的联动限幅

| IPA 状态 | 特征权重上限 | 原因 |
|---|---|---|
| IPA ≥ 0.7（生效） | **≤ 1.3** | 图像条件已提供强身份信号，文本再拉高会过饱和、塑料感 |
| IPA 0.55~0.7 | ≤ 1.3 | 同上，保持"图像为主、文本为辅" |
| IPA 不可用（降级） | **≤ 1.5** | 文本是唯一身份锚点，可放宽；超过 1.5 会烧图/畸形 |
| 无 IPA 且无 LoRA | 1.2~1.5 | 配合固定 seed 使用 |

实现：`resolveTraitWeightCap({ ipAdapterActive })` → `1.3` / `1.5`，见 `sdxlPromptSpec.ts:162-164`。

### 5.4 负面词基线（可直接复制）

```text
lowres, bad anatomy, bad hands, extra fingers, missing fingers, extra digits,
deformed, mutated, worst quality, low quality, normal quality, jpeg artifacts,
blurry, watermark, text, signature, username, extra limbs, duplicated,
multiple girls, multiple boys, 2girls, 3girls
```

兽人场景追加（按需，不要全塞）：

```text
human ears, human nose, flat face, extra ears, fused fingers
```

### 5.5 必须避免的坏习惯

| 坏习惯 | 后果 | 正确做法 |
|---|---|---|
| 堆砌质量词（`masterpiece, best quality, ultra detailed, 8k, absurdres...` 5 个以上） | 挤占 token、等效抬高 CFG、细节反而油 | 只留 2~3 个 |
| 长自然语言描述（"她有着一头银色的长发，眼神温柔…"） | SDXL 动漫底模按 tag 训练，长句被切碎成噪声 | 用逗号分隔的 Danbooru tag |
| 同一特征多写法（`white fur` + `white hair` + `silver fur`） | 条件互相抵消，颜色漂移 | 一个特征一个写法 |
| 中文 tag 与英文 tag 混用 | 中文大多不在词表，退化为无效 token | 统一英文；中文仅用于 ADetailer 检测类别（YOLO-World 支持） |
| 权重滥用（全 tag 加 1.5） | 过饱和、结构崩 | 只给身份/面部加权，其余 1.0 |
| 用负面词"否定"具体服饰（`no school uniform`） | 负向 tag 会反向强化形状 | 直接删掉该服饰 tag，改写新服饰 |
| 在 prompt 里写具体 seed/参数 | 无效 token，占位 | 参数走请求字段 |
| 每次改 3 个变量 | 无法归因 | 一次一变量（§8 流程） |

---

## 6. 需下载的 SDXL 模型清单

### 6.1 清单

| 文件名（放入后 `model_list` 显示） | 类型 | 来源（官方仓库） | 用途 | 放置目录 |
|---|---|---|---|---|
| `ip-adapter-plus_sdxl_vit-h.safetensors` | IP-Adapter Plus（SDXL） | `h94/IP-Adapter` → `sdxl_models/ip-adapter-plus_sdxl_vit-h.safetensors` | **P0 主力**：CLIP 图像嵌入锁角色 | `models/ControlNet/` |
| `ip-adapter_sdxl_vit-h.safetensors` | IP-Adapter 基础版（SDXL） | `h94/IP-Adapter` → `sdxl_models/ip-adapter_sdxl_vit-h.safetensors` | 兜底/对比基线；比 Plus 弱，权重可略高 | `models/ControlNet/` |
| `ip-adapter-plus-face_sdxl_vit-h.safetensors`（可选） | IP-Adapter Plus Face（SDXL） | `h94/IP-Adapter` → `sdxl_models/` | 仅人脸角色；**兽人无效**，本项目不推荐 | `models/ControlNet/` |
| `controlnet-canny-sdxl-1.0` | ControlNet SDXL Canny | `xinsir/controlnet-canny-sdxl-1.0` | 锁轮廓（P1） | `models/ControlNet/` |
| `controlnet-depth-sdxl-1.0` | ControlNet SDXL Depth | `xinsir/controlnet-depth-sdxl-1.0` | 锁体态/三视图（P1） | `models/ControlNet/` |
| `xinsir-controlnet-scribble-sdxl-1.0`（或 `controlnet-scribble-sdxl-1.0`） | ControlNet SDXL Scribble | `xinsir/controlnet-scribble-sdxl-1.0` | 配 `lineart_anime` 锁线稿（P1） | `models/ControlNet/` |
| `controlnet-union-sdxl-1.0-promax`（可选） | ControlNet SDXL Union ProMax | `xinsir/controlnet-union-sdxl-1.0` | 一个模型覆盖 canny/depth/pose/lineart，省空间 | `models/ControlNet/` |
| `CLIP-ViT-H-14.safetensors` | CLIP 图像编码器 | `h94/IP-Adapter` → `models/image_encoder/model.safetensors`（**需重命名为 `CLIP-ViT-H-14.safetensors`**） | IPA 的视觉编码器（vit-h 必须）；虽首次运行会自动下载，墙内建议手动放置 | `models/ControlNetPreprocessor/` |

> 官方仓库链接见 §11。SDXL 版 IP-Adapter 必须配 **ViT-H** 编码器；`ip-adapter_sdxl`（无 vit-h 后缀）配 bigG 编码器，与本项目所选模型不同，不要混用。

### 6.2 下载后如何确认

1. **重启 Forge**（模型列表在启动时扫描，热放文件不会刷新）。
2. `GET /controlnet/model_list`：应出现 `ip-adapter-plus_sdxl_vit-h`、`controlnet-depth-sdxl-1.0`、`controlnet-scribble-sdxl-1.0` 等（**无扩展名**）。2026-10-31 实测已确认三项均出现。
3. `GET /controlnet/control_types`：`IP-Adapter` 分类的 `model_list` 应新增 SDXL 项；`Canny`/`Depth` 分类同理。
4. `GET /controlnet/module_list`：应含 `CLIP-ViT-H (IPAdapter)`；若缺失说明 extensions-builtin 被禁用。
5. 首次跑 IPA 时若未预置编码器，Forge 控制台会出现下载 `CLIP-ViT-H-14.safetensors` 到 `models/ControlNetPreprocessor` 的日志；网络不可达会报 `ConnectionError`。**实测确认**该目录就是 `PreprocessorClipVisionForIPAdapter` 的读取位置（`extensions-builtin/sd_forge_ipadapter/scripts/forge_ipadapter.py:76`，`filename="CLIP-ViT-H-14.safetensors"`），放 `models/clip_vision/` 不生效。
6. 若模型列表仍不出现：检查 `config.json` 的 `control_net_models_path` 是否指向了别的目录（本机为空，走默认 `models/ControlNet`），并确认文件名未被改成带 `sd15` 字样（本项目 `isSdxlControlNetModel` 见到 `sd15` 会直接判负，`sdxlConsistencyService.ts:75-86`）。

### 6.3 一次性验证脚本（PowerShell）

```powershell
# Forge 必须已启动
$ep = "http://127.0.0.1:7860"
(Invoke-WebRequest "$ep/controlnet/model_list").Content | ConvertFrom-Json | Select-Object -ExpandProperty model_list
(Invoke-WebRequest "$ep/controlnet/control_types").Content | ConvertFrom-Json |
  Select-Object -ExpandProperty control_types |
  Select-Object -ExpandProperty 'IP-Adapter' |
  Select-Object -ExpandProperty model_list
```

判定：第二条输出里必须出现 `ip-adapter-plus_sdxl_vit-h`。只有 `ip-adapter-plus_sd15` = 仍是降级路径。

---

### 6.4 国内镜像下载命令（2026-10-31 实测落地）

本机 Forge 路径为 `G:\AI\sd-webui-forge-neo`，下列四个文件已全部下载，字节数与远端 `content-length` 一致：

```powershell
# IP-Adapter Plus (SDXL) → models/ControlNet
curl.exe -L -C - --retry 5 -o "G:\AI\sd-webui-forge-neo\models\ControlNet\ip-adapter-plus_sdxl_vit-h.safetensors" `
  "https://hf-mirror.com/h94/IP-Adapter/resolve/main/sdxl_models/ip-adapter-plus_sdxl_vit-h.safetensors"

# CLIP 编码器 → models/ControlNetPreprocessor（必须改名为 CLIP-ViT-H-14.safetensors）
curl.exe -L -C - --retry 5 -o "G:\AI\sd-webui-forge-neo\models\ControlNetPreprocessor\CLIP-ViT-H-14.safetensors" `
  "https://hf-mirror.com/h94/IP-Adapter/resolve/main/models/image_encoder/model.safetensors"

# ControlNet Depth / Scribble（xinsir 官方权重是 fp32，各约 2.4GB）→ models/ControlNet
curl.exe -L -C - --retry 5 -o "G:\AI\sd-webui-forge-neo\models\ControlNet\controlnet-depth-sdxl-1.0.safetensors" `
  "https://hf-mirror.com/xinsir/controlnet-depth-sdxl-1.0/resolve/main/diffusion_pytorch_model.safetensors"
curl.exe -L -C - --retry 5 -o "G:\AI\sd-webui-forge-neo\models\ControlNet\controlnet-scribble-sdxl-1.0.safetensors" `
  "https://hf-mirror.com/xinsir/controlnet-scribble-sdxl-1.0/resolve/main/diffusion_pytorch_model.safetensors"
```

> `-C -` 支持断点续传，中断后重跑同一条命令即可。官方 huggingface 地址墙内经常超时，`hf-mirror.com` 为同路径镜像。

---

## 7. 避坑指南

### 7.1 兽人不可用 FaceID / InstantID / PuLID

- **症状**：InstantID/PuLID 出图完全不受参考图影响；或直接报 `No face detected` / `insightface` 异常。
- **根因**：三者都以 InsightFace 人脸检测 + 人脸关键点为前置；兽脸/吻部/拟人头不在人脸分布内，检测召回≈0。这是**数据集偏差**，不是参数问题。
- **处理**：本项目一律不用；改用 IP-Adapter Plus（纯 CLIP 图像嵌入，不依赖人脸）。若要"人脸级"身份，只能走 LoRA（§4）。

### 7.2 SD1.5 模型误挂 SDXL

- **症状**：`RuntimeError: mat1 and mat2 shapes cannot be multiplied` / 通道数不匹配；或出图是彩色噪点/糊团。
- **根因**：SD1.5 ControlNet 的 cross-attention 维度（768）与 SDXL（2048）不兼容；Forge 不会自动拦。
- **处理**：只从 `/controlnet/control_types` 对应 control_type 的 `model_list` 里取 SDXL 项；文件名含 `sd15` 一律跳过（`isSdxlControlNetModel` 已实现该规则）。缺模型时降级，不硬挂。

### 7.3 IP-Adapter 权重过高锁死姿势/构图，过低不生效

- **症状（过高）**：每张图都是参考图的姿势与构图，换镜头 tag 无效；背景被带进画面。
- **症状（过低）**：权重 0.4 以下几乎无差异，像没用。
- **根因**：IPA 注入的是图像 embedding，权重直接控制其对 cross-attention 的支配度；同时 `guidance_start` 从 0 开始会连构图一起锁。
- **处理**：近景 0.8、半身 0.75、全身 0.6；`guidance_start 0.1~0.2` 给构图留自由度；把参考图裁成"角色占 60% 以上"再喂，避免背景占比过高。

### 7.4 Hires.fix 二次放大冲淡身份

- **症状**：第一遍脸对，Hires 后脸变、发色变浅、服饰细节改写。
- **根因**：第二遍是重新去噪；`denoising_strength 0.55`（项目默认）+ `hr_cfg 1.0`（Forge 默认陷阱）会大幅重绘。
- **处理**：`denoising_strength 0.35~0.45`；显式 `hr_cfg 4.5~5.0`；IPA 单元 `hr_option: "Both"`；放大器用 `4x-AnimeSharp` 而非 `Latent`。

### 7.5 ADetailer 人脸模型对兽脸召回为 0

- **症状**：脸部完全没有被修复；日志里检测框数量为 0；或修的是人类路人的脸。
- **根因**：`face_yolov8n.pt` 只在人脸数据集上训练；兽脸/吻部不在分布内。
- **处理**：`ad_model=yolov8x-worldv2.pt` + `ad_model_classes="furry face, anthro head, animal head, kemono face"`；`ad_confidence 0.25~0.35`；先用一张单角色图验证检测框，再批量。

### 7.6 CLIP skip 与 IPA 层选择

- **症状**：换 CLIP skip（1↔2）后同一 tag 的强度突变；IPA 效果忽然变弱/过强。
- **根因**：CLIP skip 决定取第几层文本特征；SDXL 动漫底模普遍在 skip=2 训练，IPA 的 cross-attention 也按该条件工作。
- **处理**：全流程固定 `CLIP_stop_at_last_layers=2`（项目默认 `:504`）；A/B 对比时不要改；`override_settings` 里显式写，避免被 UI 全局值污染。

### 7.7 seed 固定不等于姿势可复用

- **症状**：seed 相同，但换了分辨率/采样器/步数后构图完全不同；或同一参数两次出图不一致。
- **根因**：seed 只固定初始噪声；分辨率、采样器、scheduler、CFG、甚至 batch 都会改变噪声到图像的映射。
- **处理**：把 `seed + width/height + sampler + scheduler + steps + cfg + clip skip` 当作**一个不可分割的参数组**一起锁定；参数组变了就重新做基线，不要跨组比较。

### 7.8 mask 太小导致边缘接缝

- **症状**：重绘区与原图之间有一条明显色带/亮度跳变/线条断裂。
- **根因**：mask 羽化不足 + 局部裁切缺少上下文；`inpaint_full_res_padding` 太小。
- **处理**：`mask_blur 8~12`（Soft Inpainting 12~16）；`inpaint_full_res_padding 32~64`；mask 边缘离目标 ≥16px；开启 Soft Inpainting（`mask_inf 0.3`）。

### 7.9 CFG 过高导致过饱和

- **症状**：颜色发艳、边缘发光、毛发变成硬块；兽人毛色出现荧光。
- **根因**：CFG 放大条件差；SDXL 动漫底模在 7 以上就容易过饱和，叠加 IPA 与高权重 tag 更明显。
- **处理**：挂 IPA 时 `cfg 5~6.5`；核心 tag 权重 ≤1.3；必要时把 `emphasis` 保持 `Original`（本机已是 `Original`）。

### 7.10 LoRA 与 IPA 叠加过拟合

- **症状**：脸"像但塑料"；两个方案都在时五官过度锐化、颜色发灰；换装 tag 完全无效。
- **根因**：LoRA 与 IPA 都在加强同一身份方向，权重相加超过模型容量；特征 tag 又再加权，形成三重叠加。
- **处理**：LoRA 0.65~0.85 + IPA 0.55~0.65 + 特征 tag 1.0~1.15；出现冲突时先降 IPA，再降 tag，最后才降 LoRA。

### 7.11 额外：单元 `module` 用错名字

- **症状**：请求 200 但 IPA 完全无效；或 Forge 日志出现 `module not found` / 预处理被跳过。
- **根因**：A1111 生态常见的 `ip-adapter_clip_sdxl` 并不是 Forge Neo 的 module 名；Forge 只认自己注册的预处理名。
- **处理**：module 必须取自 `/controlnet/control_types` 的 `module_list`。本机正确值是 `CLIP-ViT-H (IPAdapter)`（vit-h）或 `CLIP-ViT-bigG (IPAdapter)`（bigG）。项目已按此实现：`resolveIpadapterModule(model)`（`sdxlConsistencyService.ts:400`）按模型名自动解析——文件名含 `vit-h` / `vit_h` 取 ViT-H，否则取 bigG，不再出现 `ip-adapter_clip_sdxl`（见 §10.4）。

### 7.12 【重点标记·实测】大面积蒙版出黑图：`inpainting_fill` 默认值是 0

- **症状**：局部重绘请求 200 且返回图片，但画面 95% 是黑色，只剩零星色块；蒙版越大越明显，全白蒙版必现。
- **根因**（2026-10-30 真实 Forge 对照实验）：
  - 只传 `mask / inpaint_full_res / mask_blur / inpainting_mask_invert`（**不传** `inpainting_fill`）时，Forge 用 API 默认 `inpainting_fill = 0`（`fill`），蒙版区域不是以原图内容为底，而是被"填充"后重绘；
  - 蒙版小于 10% 时症状被掩盖（只是那一小块糊），**全白蒙版时整幅潜在空间被填充 → 输出近似全黑**；
  - 补偿实验：同参数只把 `inpainting_fill` 改成 `1`（`original`），同一 seed 立刻恢复正常角色图。`inpaint_full_res` 开/关、`mask_blur` 0/12 均不影响该结论。
- **处理**：**只要带 mask 就必须显式下发 `inpainting_fill = 1`**。本项目已固化在 `sdGenerationService.ts` 的 mask 分支，并有回归单测（`sdGenerationConsistency.test.ts` 的「img2img 请求体：局部重绘字段」两条）。
- **附带结论**：局部椭圆蒙版 + `inpainting_fill=1` + `denoise 0.55` 实测只重绘蒙版区（护目镜区域被改写），发型、五官、服饰、铃铛全部原样保留——这才是"局部重绘"应有的行为。

---

### 7.13 【重点标记·修复】预设的 ControlNet 单元曾因缺 `model` 被静默跳过

- **症状**：按文档装好 SDXL ControlNet 后，`usedConditioning.controlNetUnits` 始终是 1（只有 IP-Adapter），预设声明的 lineart / depth 约束完全不生效，出图与没挂 ControlNet 一模一样。
- **根因**：`resolveConsistencyRequest` 把预设的 ControlNet 合并进请求时只带了 `module / weight / guidanceEnd`，没有解析 `model`；`buildConditioningControlNetUnits` 对 `model` 为空或非 SDXL 的单元直接 `continue`，整条单元被丢弃，**且无任何日志**。
- **修复（2026-10-31）**：新增 `resolveControlNetModelForModule(module, models)`，按 module 关键词在已探测的 SDXL 模型里挑一个（lineart→lineart/scribble/sketch/anime，depth→depth，canny→canny/edge，pose→openpose/dwpose/pose），无命中回退 union 多合一模型；合并预设单元时写入解析结果。
- **回归**：`sdGenerationConsistency.test.ts` 新增 3 条 —— 有 scribble 时单元带 model、无可用模型时跳过且绝不误挂 SD1.5、匹配规则与 union 兜底。
- **排查口诀**：遇到「装了 ControlNet 却没效果」，先看日志 `usedConditioning.controlNetUnits` 是否为 2；为 1 就检查模型名是否含 `sd15`（`isSdxlControlNetModel` 会直接判负）。

## 8. 验证标准

### 8.1 五维评分表（1~5 分）

| 维度 | 1 分 | 3 分 | 5 分 | 判据要点 |
|---|---|---|---|---|
| 五官 | 完全不同的脸 | 同族但可辨差异（眼形/吻部走样） | 一眼认出同一角色，瞳色/吻部/面部标记一致 | 眼睛形状、瞳色、吻部长度、面部花纹 |
| 发型 | 长度/颜色/发型都变 | 颜色对、结构大致对 | 长度、发色、刘海/鬓角/兽耳位置全对 | 发梢走向、兽耳位置与耳内色 |
| 服饰 | 换了整套 | 主色与大致款式对 | 领口、袖型、配饰、纹样一致 | 领结/徽章/裙摆褶 |
| 体型 | 比例/身高明显不同 | 大致比例对 | 头身比、肩宽、尾巴形态一致 | 头身比、四肢粗细、尾巴长度与蓬松度 |
| 画风 | 像另一个模型 | 线稿/上色接近 | 线宽、上色习惯、阴影层次一致 | 与参考图同底模观感 |

> 评分只看**与参考图的一致性**，不看"好不好看"。画面质量单独记为备注，不混入总分。

### 8.2 固定 seed A/B 流程（3 张）

1. 选定同一角色、同一参考图、同一分辨率与参数组（§7.7 的不可分割参数组）。
2. 固定 `seed=20261030`，连续生成 3 张：
   - A1：无 IPA（仅 tag，当前基线）
   - A2：IPA `weight=0.78`（近景）或 `0.62`（全身）
   - A3：IPA + ControlNet（可选）
3. 每张记录实际 seed（Forge `info.seed`）、最终 prompt、`usedConditioning`。
4. 盲评（打乱文件名）按 §8.1 打分，取 3 张平均分；A2 相对 A1 每维应 ≥+1 分。

### 8.3 跨场景 4 张（正 / 侧 / 背 / 表情）

| # | 场景 | prompt 关键差异 | 期望 |
|---|---|---|---|
| S1 | 正面半身 | `upper body, looking at viewer` | 五官/发型/服饰全维 ≥4 |
| S2 | 侧面 | `from side, profile` | 吻部轮廓、耳朵位置一致；允许发型遮挡 |
| S3 | 背面 | `from behind` | 尾巴、背部服饰结构一致；允许看不到脸 |
| S4 | 表情 | 换 `smile` → `crying`，denoise 0.35 | 五官结构不变，仅表情变 |

四张必须同 seed 参数组；S2/S3 若崩，优先加 `depth` ControlNet（三视图场景）。

### 8.4 记录模板

| 日期 | 角色 | 底模 | seed | 预设 | IPA weight | CN | S1 五官 | S1 发型 | S1 服饰 | S1 体型 | S1 画风 | 总分 | 结论 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-10-30 | 犬娘 A | rinAnim8draw_v30 | 20261030 | reference-portrait | 0.78 | 无 | 4 | 4 | 4 | 4 | 4 | 20 | 达标 |

建议把每条记录同时写入生成结果的 `usedPrompt` 快照旁（项目已在 `generateTxt2Img` 回传 `finalPrompt` 与 `seed`，`:1780`）。

### 8.5 达标阈值

- **每维 ≥ 4 分**；
- **总分 ≥ 18 / 25**；
- 跨场景 4 张中至少 **3 张达标**（S3 背面允许"体型/服饰"各降 1 分）。
- 未达标时按 §9 排查，不允许"再抽几张碰运气"作为修复手段。

### 8.6 本次实测记录（2026-10-30，真实 Forge）

环境：Forge Neo `http://127.0.0.1:7860`；底模 `Furry\molKeunMix_deepblueV2EPS.safetensors`；步数 14、CFG 6、`DPM++ 3M SDE / Karras`、CLIP skip 2；`seed=20261030`；角色卡 `appData/data/characters/Kanako.png`（棕毛狐娘、黑发、护目镜、粉和服、铃铛）。

| # | 场景 | 关键请求事实（抓包证据） | 五官 | 发型 | 服饰 | 体型 | 画风 | 结论 |
|---|---|---|---|---|---|---|---|---|
| run1~3 | 参考图生成 txt2img ×3 | 3 次 `seed=20261030`，无 `alwayson_scripts`（降级路径）；三张 base64 长度均为 571232（像素级一致） | 1 | 2 | 2 | 2 | 1 | **不达标（已知偏差）**：底模是 glitch/deepblue 风格混合模型，14 步下呈故障艺术，五官不可辨 |
| run4 | 二次编辑 img2img（`edit-subtle`） | `denoising_strength=0.35`、`seed` 已下发、`ADetailer` 存在且 `ControlNet` 不存在（按键合并生效） | 4 | 5 | 5 | 5 | 4 | 达标（23/25）：护目镜/铃铛/粉和服/兽耳/黑发全保留；瞳色受 trait tag `red eyes` 影响（原卡为紫红） |
| run5 | 局部重绘（椭圆蒙版，`inpainting_fill=1`） | `mask` 真实下发；`inpaint_full_res=true`、`mask_blur=12`、`inpainting_mask_invert=0`、`inpainting_fill=1` | 4 | 5 | 5 | 5 | 5 | 达标（24/25）：仅蒙版区（护目镜/额发）被改写，其余原样 |
| run6 | 全白蒙版（`inpainting_fill=1`） | 同上字段，蒙版覆盖整幅 | 4 | 4 | 4 | 4 | 4 | 达标（20/25）：改 `inpainting_fill` 前此用例输出 95% 黑图（见 §7.12） |

**验证结论**

1. **能力探测与降级路径可用**：本机只有 SD1.5 版 IP-Adapter，`checkStatus` 正确返回 `sdxlIpAdapterModels: []` 与 `fallbackReason`，出图不报错、只带 warning，且**没有误挂任何 SD1.5 单元**。
2. **固定 seed 的确定性达标**：同 seed 三次 txt2img 的 base64 长度完全一致。
3. **二次编辑 / 局部重绘达标**：身份要素（护目镜、铃铛、和服、兽耳、发色）在 img2img 与 mask 重绘后均保留。
4. **已知偏差（不归因于一致性管线）**：参考图生成（txt2img）在 `molKeunMix_deepblueV2EPS` 底模下呈 glitch 画风，无法做五官评分。换成常规动漫 SDXL 底模（如 Illustrious / NoobAI 系列）后应重跑 §8.2 的 A/B 流程复评——这是底模风格冲突，不是注入逻辑缺陷（同底模走 img2img 低降噪即正常）。
5. 运行时截图/图片留档于本机临时目录 `C:\Users\master\AppData\Local\Temp\sdxl-consistency-verify\`（run1~run6、mask-face.png、mask-white.png），非交付物。

### 8.7 装齐 SDXL 模型后的实图回退记录（2026-10-31，重点标记）

**背景**：v1.19.2 补齐 IP-Adapter Plus SDXL + ControlNet Depth/Scribble + CLIP-ViT-H 后，
用真实角色卡按默认预设出图，用户给出结论：**「经过实际测试，加了还不如不加」**。

**劣化表现（用户原话）**

| 维度 | 表现 |
|---|---|
| 画风 | 被参考图 / ControlNet 线稿风格拽走，与底模原本观感不一致 |
| 颜色 | 整体色调偏移（偏参考图的低饱和 / 蓝调） |
| 人物 | 五官、脸型、发型不像参考角色，也比纯提示词出图更失真 |

**归因（按影响权重排序）**

1. **IP-Adapter 权重过高**：预设 0.62~0.8 对本机 glitch/风格化混合底模属过约束，图像嵌入压过文本条件。
2. **ControlNet lineart_anime 与兽人角色冲突**：线稿先验偏人类动漫形体，强约束下吻部/兽耳被拉直。
3. **底模风格冲突**：`molKeunMix_deepblueV2EPS` 等混合模型本身风格化强，叠加参考图风格后叠加失真。
4. **Hires 第二遍 denoise 0.55 偏高**：放大阶段再次去噪，身份与画风被二次冲淡（见 §2.7）。

**处置结论**：一致性**不作为默认行为**。v1.19.3 起：普通出图零注入（请求体回到 v1.19.0 之前形态），
仅在素材生成弹窗内手动勾选「角色一致性」时生效；设置页删除「启用角色一致性」开关，只保留默认权重。

**若后续仍想启用一致性，建议的最小改动顺序**：① IPA 权重降到 0.35~0.45；② 不挂 ControlNet；
③ Hires denoise 降到 0.35~0.4；④ 换常规动漫 SDXL 底模后再按 §8.2 A/B 复评。

---

## 9. 常见问题排查清单

| 现象 | 检查项（按顺序） | 处置动作 |
|---|---|---|
| **脸变了** | ① IPA 是否真的挂上（`/controlnet/model_list` 有 SDXL 模型？单元 `enabled=true`？）② `weight` 是否 <0.55 ③ denoise 是否 >0.4 ④ Hires denoise 是否 0.55 ⑤ ADetailer 是否用错人脸模型 | 补模型 → 提 weight 到 0.75 → denoise 降到 0.35 → Hires 降到 0.35~0.45 → 换 YOLO-World + classes |
| **衣服变了** | ① 旧服饰 tag 是否还在 ② 服饰 tag 权重是否 >1.2 ③ IPA 是否 >0.8（把旧衣贴回）④ denoise 是否 >0.5 | 删旧 tag、加新 tag（1.05~1.15）→ IPA 降到 0.6 → denoise 0.45 |
| **画风变了** | ① checkpoint 是否被切换 ② 采样器/scheduler 是否变了 ③ CLIP skip 是否变了 ④ LoRA 是否带偏画风 ⑤ Hires 放大器是否换了 | 固定 checkpoint + 参数组；CLIP skip 固定 2；降 LoRA 到 0.65；放大器回 `4x-AnimeSharp` |
| **构图崩了** | ① IPA `guidance_start` 是否 0 且 weight >0.8 ② ControlNet weight 是否 >0.6 ③ 分辨率是否越界 ④ `pixel_perfect` 是否 false | `guidance_start` 提到 0.15；IPA 降到 0.55~0.65；CN 降到 0.35~0.45；分辨率回 832×1216/1024×1024 |
| **多个人物** | ① prompt 是否缺 `1girl, solo` ② 是否用了 `character sheet` ③ 负面词是否缺 `multiple girls, 2girls` ④ 三视图是否未用 `solo` | 补 `1girl/solo`；删 `character sheet`（项目已修）；补多人物负面词；三视图模板加 `white background, solo` |
| **手崩** | ① 手是否在画面内且太小 ② 是否缺 `bad hands` 类负面词 ③ ADetailer 是否只修了脸 ④ denoise 是否过高 | 缩小景别（`upper body`）；补手部负面词；加 hand ADetailer（`hand_yolov8n.pt`）；denoise ≤0.45 |
| **边缘接缝** | ① mask 是否太小 ② `mask_blur` 是否 <8 ③ `inpaint_full_res_padding` 是否 <32 ④ 是否未开 Soft Inpainting | 扩 mask ≥16px；`mask_blur 10~12`；padding 48~64；开 Soft Inpainting（`mask_inf 0.3`） |
| **整幅近黑 / 只剩零星色块** | ① 请求体是否缺 `inpainting_fill`（默认 0 就是元凶）② 蒙版是否接近全白 ③ denoise 是否 ≥0.55 且蒙版覆盖 >80% | 显式传 `inpainting_fill: 1`；缩小蒙版；本就整图改图时改用 img2img 不带 mask（§7.12） |
| **生成超时** | ① Forge 队列是否卡住（`/sdapi/v1/progress`）② IPA+CN 单元数是否 >3 ③ 是否 Hires×2 且 steps 高 ④ 是否 6 张以上参考图 ⑤ 显存是否溢出 | 减单元（≤2）；steps 28、Hires 20~30；参考图 ≤3；清队列重启 Forge；必要时降分辨率 |

---

## 10. 与本项目代码的映射

### 10.1 现有文件与职责

| 文件 | 关键位置 | 当前职责 | 一致性相关缺口 |
|---|---|---|---|
| `src/main/services/sdGenerationService.ts` | `generateTxt2Img` `:1610`；请求体 `:1666-1692` | 立绘/一般/三视图/对话出图 | 已注入 `alwayson_scripts`（ADetailer + ControlNet 按键合并） |
| 同上 | `generateExpression` `:1211`；`executeImg2ImgPass` `:1399` | 表情/二次编辑 img2img | 已补 `seed`（`-1`/-固定值）、`mask`、`inpainting_fill=1`；`alwayson_scripts` 已由整体赋值改为按键合并 |
| 同上 | Hires 注入 `:1708-1743` | txt2img 高清 | `denoising_strength` 默认 0.55 偏高（身份冲淡） |
| 同上 | ADetailer 组装 `:1445-1526` | 兽脸修复（仅 img2img） | txt2img 路径没有 ADetailer |
| `src/main/services/sdxlConsistencyService.ts` | 探测 `:226`；预设 `:315`；module 解析 `:400`；单元构建 `:428`/`:501`；脚本合并 `:566` | 能力探测 + 预设 + 单元 JSON | 已接入 `sdGenerationService`（`resolvePlanForRequest` 按需探测 + `getSdxlCapabilities` TTL 缓存） |
| `src/shared/utils/sdxlPromptSpec.ts` | 排序 `:133`；限幅 `:162`；tag 生成 `:179` | 特征顺序/加权/负面基线 | 已接入 `applyTraitsAndLora` → `applyConsistencyToPrompt`（IPA 生效时核心特征上限 1.3，降级 1.5） |
| `src/renderer/components/Character/CharacterDialogueChat/assetPromptTemplates.ts` | `:71-100` | 立绘/一般/三视图模板 | 模板顺序与 §5 不完全一致（质量词在前部之后仍靠后，可保留） |

### 10.2 预设与代码的逐项对照

| 预设 id | 代码常量（`SDXL_CONSISTENCY_PRESETS`） | scene | denoise | IPA weight | CN | seed |
|---|---|---|---|---|---|---|
| `reference-portrait` | `:319-325` | txt2img | — | 0.80 | 无 | lock |
| `reference-fullbody` | `:326-333` | txt2img | — | 0.62 | `lineart_anime` 0.45 / end 0.7 | lock |
| `reference-three-view` | `:334-341` | txt2img | — | 0.58 | `depth_anything` 0.50 / end 0.75 | lock |
| `edit-subtle` | `:342-349` | img2img | 0.35 | 0.65 | 无 | lock |
| `edit-outfit` | `:350-357` | img2img | 0.50 | 0.60 | 无 | lock |
| `edit-inpaint` | `:358-366` | img2img | 0.55 | 0.55 | 无；`inpaint.fullRes=true / padding=32 / maskBlur=12` | lock |

参数与本文 §2/§3 一致：`edit-inpaint.maskBlur=12` 落在 §3.3 的 8~12 区间内；IPA 单元 `module` 由 `resolveIpadapterModule(model)` 按模型名解析（`vit-h` → ViT-H，否则 bigG），预设里不再写死 module 名（§10.4）。

### 10.3 落地位置（建议的最小改动面）

1. **`SDGenerationOptions` 增加 `consistency` 块**：`preset`、`referenceImages[]`、`ipAdapter{enabled,weight,guidanceStart,guidanceEnd,module,model}`、`controlNetUnits[]`、`maskBase64`（全部可选，缺省行为不变）。
2. **`generateTxt2Img`**：在 body 组装后合并
   `body.alwayson_scripts = buildAlwaysOnScripts({ adetailerArgs, controlNetUnits })`（`:566`，
   该纯函数已实现按键合并，缺一不影响其余）；
   ADetailer 参数复用 `:1463-1519` 的组装逻辑（抽成独立函数，避免 txt2img/img2img 两份实现漂移）。
3. **`executeImg2ImgPass`**：把 `requestBody.alwayson_scripts = { ADetailer }`（`:1521`）改为
   `buildAlwaysOnScripts({ adetailerArgs, controlNetUnits })`（`:566`），ADetailer 与 ControlNet 各写独立键，互不覆盖。
4. **img2img 补字段**：`seed`（默认 `options.seed ?? -1`）、`mask`、`mask_blur`、`inpaint_full_res`、`inpaint_full_res_padding`、`inpainting_mask_invert`（mask/inpaint 计划已由 `resolveConsistencyRequest` 产出，`:644`）。
5. **能力探测**：在 `checkStatus`（`:799`）之外调用 `probeSdxlConditionCapabilities(endpoint)`，结果随状态回传；缺失模型时返回 `warning` + `missingSdxlModels`，**不阻断生成**。
6. **特征注入**：`applyTraitsAndLora`（`:951`）改为调用 `applyConsistencyToPrompt`，按 `ipAdapterActive` 选择 1.3/1.5 上限；`{traits}` 不存在时前插。
7. **结果回传**：`SDGenerationResult` 增加 `usedConditioning`（IPA 模型/权重、CN 单元数、presetId、fallbackReason），写进 `logs/image-generation` 快照，便于 §8 记录。

### 10.4 字段与取值核实结论（2026-10-30 已同步代码）

**已修正 / 已核实**

| 项 | 最终取值 | 依据 |
|---|---|---|
| IPA 单元 `module` | 不再写死；`resolveIpadapterModule(model)`（`:400`）按模型名解析：文件名含 `vit-h` / `vit_h` → `CLIP-ViT-H (IPAdapter)`，否则 → `CLIP-ViT-bigG (IPAdapter)` | Forge 只注册这两个 CLIP-Vision 预处理名（`forge_ipadapter.py:76-80`）；`ip-adapter_clip_sdxl` 在本机不存在 |
| 单元字段集 | 仅 `enabled / image / module / model / weight / guidance_start / guidance_end / pixel_perfect / resize_mode / control_mode / hr_option`（`buildIpadapterControlNetUnit` `:428-447`） | `ControlNetUnit` dataclass 字段白名单（`external_code.py:154-176`），`from_dict()` 丢弃未知键（`:206`） |
| `ipadapter` 子对象 | **已删除**，单元 JSON 不再携带（原为 A1111 扩展私有字段，`from_dict` 会静默丢弃） | 同上 |
| `weight_type` | 单元 JSON 中**已删除**；预设里的 `weightType: 'linear'` 只作语义标注，不下发、`buildIpadapterControlNetUnit` 不消费 | `forge_ipadapter.py:22,45` 写死 `original`，API 无法切换；身份强度只由顶层 `weight` 控制 |
| `edit-inpaint` 的 `maskBlur` | 4 → **12**（`:365`），与 §3.3 建议 8~12 对齐；缺省值 `DEFAULT_INPAINT_MASK_BLUR=12`（`:631`） | 与本文参数表一致 |

**仍待处理（功能接线，不是字段错误）**

| 项 | 现状 | 待办 |
|---|---|---|
| `sdxlConsistencyService` 消费方 | 0（仅 `__tests__/sdxlConsistencyService.test.ts` 引用，`sdGenerationService` 尚未调用） | 待 Task 3 接入 `generateTxt2Img` / `executeImg2ImgPass` 后更新本节 |
| `sdxlPromptSpec` 消费方 | 0（仅 `__tests__/sdxlPromptSpec.test.ts` 引用） | 待 Task 3 接入 `applyTraitsAndLora` 后更新本节 |
| `reference-three-view` CN module | `depth_anything` | `depth_anything_v2` 或 `depth_midas`（本机已注册） |

### 10.5 与 Qwen 路径的边界

- `generateQwenWithReferences`（Qwen-Image 2.1）使用 `alwayson_scripts["ImageStitch Integrated"]`，与 SDXL 的 `ControlNet` 完全隔离；
- **禁止**把 `ControlNet`/IP-Adapter 单元写入 Qwen 请求体，也禁止把 `init_images`/ADetailer 混入 Qwen（`qwen21ReferenceBuilder.ts:18-47` 已记录该互斥关系）；
- Qwen 引擎分支还需剔除 `CLIP_stop_at_last_layers`（`sdGenerationService.ts:1686-1691`），SDXL 一致性参数不得渗入。

---

## 11. 来源链接

### 社区工作流 / 参数经验

- [How to Create Consistent Characters Across AI Scenes: Prompt Patterns (2025)](https://skywork.ai/blog/how-to-consistent-characters-ai-scenes-prompt-patterns-2025/)
- [Character Consistency Across Multiple Images — Fix Guide (2025)](https://www.apatero.com/blog/character-consistency-multiple-images-ai-generation-fix-2025)
- [ComfyUI IPAdapter FaceID Workflow — No LoRA (2025)](https://www.apatero.com/blog/comfyui-ipadapter-faceid-workflow-ai-influencers-no-lora-2025)
- [IP-Adapter + ControlNet Combo: Did It Kill Style Transfer? (2025)](https://www.apatero.com/blog/ip-adapter-controlnet-combo-killed-style-transfer-2025)
- [Kohya-ss LoRA Training Complete Guide (2025)](https://www.apatero.com/blog/kohya-ss-lora-training-complete-guide-2025)
- [Civitai LoRA Training Guide](https://neurocanvas.net/blog/civitai-lora-training-guide/)
- [RunDiffusion img2img Documentation](https://www.rundiffusion.com/img2img-docs)

### 论文 / 官方项目

- [InstantID 官方项目页](https://instantid.github.io/)
- [InstantID: Zero-shot Identity-Preserving Generation in Seconds (arXiv:2401.07519)](https://arxiv.org/pdf/2401.07519)
- [PuLID: Pure and Lightning ID Customization via Contrastive Alignment (NeurIPS 2024)](https://papers.nips.cc/paper_files/paper/2024/file/409fcc9d24b549969b8b9be68b56a7be-Paper-Conference.pdf)

### Forge / ControlNet API 参考

- [sd-webui-controlnet API Reference (DeepWiki)](https://deepwiki.com/Mikubill/sd-webui-controlnet/6-api-reference)
- [stable-diffusion-webui-reForge — ControlNet and IPAdapter (DeepWiki)](https://deepwiki.com/Panchovix/stable-diffusion-webui-reForge/5.3-controlnet-and-ipadapter)
- [stable-diffusion-webui-reforged (DeepWiki)](https://deepwiki.com/Panchovix/stable-diffusion-webui-reforged/)

### 模型仓库（官方 Hugging Face）

- [h94/IP-Adapter（含 `sdxl_models` 与 CLIP 图像编码器）](https://huggingface.co/h94/IP-Adapter)
- [xinsir/controlnet-canny-sdxl-1.0](https://huggingface.co/xinsir/controlnet-canny-sdxl-1.0)
- [xinsir/controlnet-depth-sdxl-1.0](https://huggingface.co/xinsir/controlnet-depth-sdxl-1.0)
- [xinsir/controlnet-scribble-sdxl-1.0](https://huggingface.co/xinsir/controlnet-scribble-sdxl-1.0)

### 本机源码（证据链）

- `G:\AI\sd-webui-forge-neo\extensions-builtin\sd_forge_ipadapter\scripts\forge_ipadapter.py`（IPA 预处理与 `weight_type` 写死 `original`）
- `G:\AI\sd-webui-forge-neo\extensions-builtin\sd_forge_controlnet\lib_controlnet\external_code.py`（`ControlNetUnit` 字段白名单）
- `G:\AI\sd-webui-forge-neo\extensions-builtin\sd_forge_controlnet\lib_controlnet\api.py`（`/controlnet/control_types`、`/controlnet/model_list`）
- `G:\AI\sd-webui-forge-neo\extensions-builtin\soft-inpainting\scripts\soft_inpainting.py`（Soft Inpainting 参数顺序与默认值）
- `G:\AI\sd-webui-forge-neo\modules\api\models.py` / `modules\processing.py`（img2img `mask`/`inpaint_full_res`/`mask_blur` 字段）
