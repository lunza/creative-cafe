import { forwardRef, useImperativeHandle, useState, useCallback, useMemo } from 'react';
import { Card, Form, Input, Select, AutoComplete, Button, Slider, InputNumber, Switch, Tooltip, Alert, Space, Collapse, Radio, message } from 'antd';
import { ApiOutlined, SyncOutlined, QuestionCircleOutlined, SettingOutlined } from '@ant-design/icons';
import { useSettingStore } from '../../stores/settingStore';
import { SDWebuiConfig } from '../../types/setting';
// Spec: settings-feature-optimization-report / M-2, CR-2（面板骨架收敛到共享 hook；
// 域默认值单一来源 shared/settingDefaults，消除面板内联 DEFAULT_* 复制）
import { useSettingsPanel } from './hooks/useSettingsPanel';
import { DEFAULT_SD_WEBUI_CONFIG } from '@shared/settingDefaults';

// Spec: add-ai-expression-generation / Task 6

/**
 * SDWebuiSettings 暴露给父组件的 ref 接口。
 * 通过 getFormValues() 取出表单当前值，由 Settings.tsx 的 handleSave 合并到
 * updatedSetting.sdWebui 中保存；isDirty/resetFields/refreshFromStore 支撑
 * 保存三态化（M-1）、统一重置（UI-3）、保存失败回滚（M-9）。
 */
export interface SDWebuiSettingsRef {
  getFormValues: () => SDWebuiConfig | undefined;
  /** Spec: settings-feature-optimization-report / M-1, UI-1（保存按钮脏检测：与初始化快照比较） */
  isDirty: () => boolean;
  /** Spec: settings-feature-optimization-report / UI-3（统一重置契约：复位为默认配置） */
  resetFields: () => void;
  /** Spec: settings-feature-optimization-report / M-9（保存失败后还原为 store 中上次保存的值） */
  refreshFromStore: () => void;
}

interface SDWebuiSettingsProps {
  /** Spec: M-1 — 脏状态变化时通知父组件（驱动保存按钮三态化） */
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * SD WebUI 常用采样器预设列表（用户也可手动输入自定义采样器名）。
 * 来源：SD WebUI /sdapi/v1/samplers 常见返回值 + SDXL 推荐采样器。
 * 【重点标记 - 采样器可配置】早期版本无此下拉，导致 Sampling Method 固定无法更改。
 */
const SAMPLER_OPTIONS = [
  { label: 'DPM++ 3M SDE（SDXL 精细，默认）', value: 'DPM++ 3M SDE' },
  { label: 'DPM++ 2M SDE（SDXL 高质量）', value: 'DPM++ 2M SDE' },
  { label: 'DPM++ 2M（SDXL 通用）', value: 'DPM++ 2M' },
  { label: 'DPM++ SDE', value: 'DPM++ SDE' },
  { label: 'Euler a', value: 'Euler a' },
  { label: 'Euler', value: 'Euler' },
  { label: 'DDIM', value: 'DDIM' },
  { label: 'UniPC', value: 'UniPC' },
  { label: 'LCM', value: 'LCM' },
];

/**
 * Forge Neo 调度器预设列表（2026-07-29 新增）。
 * Forge Neo 将采样器与调度器分离，scheduler 控制 sigma 调度曲线。
 */
const SCHEDULER_OPTIONS = [
  { label: 'Karras（默认，适合大多数场景）', value: 'Karras' },
  { label: 'Automatic（自动选择）', value: 'Automatic' },
  { label: 'Exponential（更快，细节略少）', value: 'Exponential' },
  { label: 'Normal', value: 'Normal' },
  { label: 'Simple', value: 'Simple' },
  { label: 'Uniform', value: 'Uniform' },
  { label: 'Align Your Steps', value: 'Align Your Steps' },
  { label: 'Beta', value: 'Beta' },
];

/**
 * ADetailer 检测模型预设列表（用户也可手动输入）。
 * 来源：ADetailer-Neo 内置模型 + 常见下载模型。
 * - face_yolov8n.pt：2D/真实人脸，速度快（默认）
 * - face_yolov8s.pt：2D/真实人脸，精度更高（参数量 3 倍）
 * - face_yolov9c.pt：更高精度
 * - hand_yolov8n.pt：手部检测
 * - person_yolov8n-seg.pt：全身分割
 * - mediapipe_face_*：真实人脸专用
 *
 * 【重点标记 - Furry/拟人生物面部识别扩展（2026-08-07）】
 * 新增 3 个模型，覆盖 furry/兽人/动物面部场景（详见 docs/FIX_RECORDS.md §7.18）：
 * - yolov8x-worldv2.pt：YOLO-World 开放词汇，ADetailer-Neo 预装，
 *   配合 adModelClasses 字段可零样本检测任意类别（如 furry face, anthro head）
 * - Anzhc HeadHair seg y8m.pt：社区头部+毛发分割，对兽人头部覆盖更全（含耳朵/毛发）
 * - Anzhc Face seg 640 v4 y11n.pt：高精度插画人脸（mAP50=0.835，远超 face_yolov8n 的 0.660）
 */
const ADETAILER_MODEL_OPTIONS = [
  { label: 'face_yolov8n.pt（默认，2D/真实人脸，速度快）', value: 'face_yolov8n.pt' },
  { label: 'face_yolov8s.pt（2D/真实人脸，精度更高）', value: 'face_yolov8s.pt' },
  { label: 'face_yolov9c.pt（更高精度）', value: 'face_yolov9c.pt' },
  { label: 'hand_yolov8n.pt（手部检测）', value: 'hand_yolov8n.pt' },
  { label: 'person_yolov8n-seg.pt（全身分割）', value: 'person_yolov8n-seg.pt' },
  { label: 'person_yolov8s-seg.pt（全身分割，精度更高）', value: 'person_yolov8s-seg.pt' },
  { label: 'mediapipe_face_full（真实人脸）', value: 'mediapipe_face_full' },
  { label: 'mediapipe_face_short（真实人脸）', value: 'mediapipe_face_short' },
  { label: 'mediapipe_face_mesh（真实人脸网格）', value: 'mediapipe_face_mesh' },
  // 【重点标记 - Furry/拟人生物面部识别扩展（2026-08-07）】
  // 3 个新增模型，覆盖 furry/兽人/动物面部场景：
  // - yolov8x-worldv2.pt：YOLO-World 开放词汇，ADetailer-Neo 预装，
  //   配合 adModelClasses 字段检测任意类别（选择后下方出现「检测类别」输入框）
  // - Anzhc HeadHair seg y8m.pt：社区头部+毛发分割，对兽人头部覆盖更全（含耳朵/毛发）
  // - Anzhc Face seg 640 v4 y11n.pt：高精度插画人脸（mAP50=0.835，远超 face_yolov8n 的 0.660）
  { label: 'yolov8x-worldv2.pt（YOLO-World 开放词汇，furry/兽人，需配合下方「检测类别」）', value: 'yolov8x-worldv2.pt' },
  { label: 'Anzhc HeadHair seg y8m.pt（社区头部+毛发分割，兽人覆盖更全，需下载）', value: 'Anzhc HeadHair seg y8m.pt' },
  { label: 'Anzhc Face seg 640 v4 y11n.pt（高精度插画人脸，mAP 0.835，需下载）', value: 'Anzhc Face seg 640 v4 y11n.pt' },
];

/**
 * 模型类型预设参数（Spec: integrate-nl-driven-sd-models / Task 2）
 * 与 src/main/services/sdGenerationService.ts 的 MODEL_TYPE_PRESETS 保持一致。
 * 为避免跨进程导入问题，在组件内内联定义。
 */
const MODEL_TYPE_PRESETS: Record<string, { denoising: number; steps: number; cfgScale: number; sampler: string; scheduler: string; adetailerEnabled: boolean; width: number; height: number }> = {
  'sdxl': { denoising: 0.55, steps: 28, cfgScale: 7, sampler: 'DPM++ 3M SDE', scheduler: 'Karras', adetailerEnabled: true, width: 512, height: 512 },
  // [2026-10-23] 用户要求只保留 SDXL 与 2.1，已删除 qwen-image(2512) / qwen-image-edit / flux2 预设
  // Qwen-Image-2.1：cfgScale 2.5（qwen21 引擎 shift 动态 0.5~0.9，高 CFG 会过曝/崩结构）
  'qwen-image-2.1': { denoising: 1.0, steps: 25, cfgScale: 2.5, sampler: 'Euler', scheduler: 'Normal', adetailerEnabled: false, width: 1024, height: 1024 },
  // [2026-11-13] Anima（标签范式，Forge txt2img）：Euler a / 25 步 / CFG 5 / 无 ADetailer / 1024×1024。
  // 与主进程 MODEL_TYPE_PRESETS['anima'] 一致；scheduler 'Automatic' 对应 Forge Neo 下
  // "Euler a" 的 Euler+Automatic 映射语义（Task 2.1 实测确认）。
  'anima': { denoising: 1.0, steps: 25, cfgScale: 5, sampler: 'Euler a', scheduler: 'Automatic', adetailerEnabled: false, width: 1024, height: 1024 },
  // [2026-11-13] MiniMax-H3-Image（ComfyUI 后端专用）：采样固定 euler/simple / 6 步 / CFG 1 / 不支持负面提示词。
  // 实际请求体由 minimaxH3Service 构造，本预设仅提供与主进程一致的参数形状。
  'minimax-h3': { denoising: 1.0, steps: 6, cfgScale: 1, sampler: 'euler', scheduler: 'Simple', adetailerEnabled: false, width: 1024, height: 1024 },
};

/**
 * 根据模型文件名自动检测模型类型（Spec: integrate-nl-driven-sd-models / Task 2）
 * 与 src/main/services/sdGenerationService.ts 的 detectModelType 逻辑一致。
 */
const detectModelTypeFromName = (modelName: string): 'sdxl' | 'qwen-image-2.1' | 'anima' | 'minimax-h3' => {
  const lower = (modelName || '').toLowerCase();
  // [2026-11-13] 与主进程 detectModelType 四值规则一致：
  // - 文件名含 'anima'（如 molKeunMix_anima38B_denoiser-only-bf16.safetensors）→ 'anima'
  // - 任何 Qwen 系模型（含 2512 / edit）→ 'qwen-image-2.1'；其余 → 'sdxl'
  if (lower.includes('anima')) return 'anima';
  if (lower.includes('qwen')) return 'qwen-image-2.1';
  return 'sdxl';
};

/**
 * [2026-11-13] 引擎切换影响范围横幅文案（Spec: integrate-minimax-h3-and-anima-image-models / Task 4.2）。
 * 范式分组与 imageEngine.ts isNaturalLanguageEngine 保持一致：
 * sdxl / anima 为标签范式，qwen-image-2.1 / minimax-h3 为自然语言范式。
 */
const ENGINE_BANNER: Record<string, { type: 'success' | 'info'; message: string; description: string }> = {
  'sdxl': {
    type: 'info',
    message: '当前引擎：SDXL（标签控制）',
    description: '角色卡素材管理与对话模式图片生成都会使用 Danbooru 标签控制：由 AI 生成/审计标签、支持标签权重与视角镜头；对话中的表情图层走 img2img + ADetailer。',
  },
  'qwen-image-2.1': {
    type: 'success',
    message: '当前引擎：Qwen-Image 2.1（自然语言控制）',
    description: '角色卡素材管理与对话模式图片生成都会切换为自然语言形态：用完整句子描述画面，不再生成或审计 Danbooru 标签，界面不再显示视角镜头等标签控件。',
  },
  'anima': {
    type: 'info',
    message: '当前引擎：Anima（标签控制，Forge 底模）',
    description: '使用 Danbooru 标签范式（复用 SDXL 标签模板与情绪 tag），经 Forge txt2img 出图并在生成前自动切换到下方配置的 Anima 底模；不支持 ADetailer / Hires.fix / 角色一致性。',
  },
  'minimax-h3': {
    type: 'success',
    message: '当前引擎：MiniMax-H3-Image（自然语言控制，ComfyUI 后端）',
    description: '角色卡素材管理与对话模式图片生成都会切换为自然语言形态（与 Qwen 共用自然语言路由）；不支持负面提示词（传入将被静默丢弃），采样固定 6 步 / CFG 1。',
  },
};

/**
 * Stable Diffusion WebUI 设置面板（Spec: add-ai-expression-generation / Task 6）
 *
 * UI 组成：
 *  - 端点 URL 输入 + 连接测试按钮（调用 window.electronAPI.sd.checkStatus）
 *  - 模型下拉（调用 window.electronAPI.sd.getModels 拉取，含「使用当前」选项）
 *  - Denoising Strength 滑块（0.1-0.9，步进 0.05）
 *  - Steps 数值输入（1-100）
 *  - CFG Scale 数值输入（1-20）
 *  - ADetailer 面部修复开关（默认开）+ 说明 tooltip
 *  - 自定义负面提示词 TextArea（可选）
 *
 * 与 VectorConfigPanel 同样使用 forwardRef + 自有 Form 实例：
 * 父组件通过 ref.current.getFormValues() 在保存时获取表单值，
 * 不混入 Settings.tsx 主表单的扁平字段命名空间。
 */
const SDWebuiSettings = forwardRef<SDWebuiSettingsRef, SDWebuiSettingsProps>(({ onDirtyChange }, ref) => {
  // Spec: settings-feature-optimization-report / M-2, CR-2 — 面板骨架收敛到
  // useSettingsPanel 共享 hook。selectedLoras 不在表单中编辑（由 LoRA 选择
  // Modal 直接写 setting），经 getExtraSaveValues 在保存值中直传（不进表单快照）。
  const { form, refHandle } = useSettingsPanel({
    configKey: 'sdWebui',
    defaults: DEFAULT_SD_WEBUI_CONFIG,
    onDirtyChange,
    getExtraSaveValues: () => {
      const loras = useSettingStore.getState().setting?.sdWebui?.selectedLoras;
      return loras ? { selectedLoras: loras } : {};
    },
  });
  useImperativeHandle(ref, () => refHandle, [refHandle]);

  // 模型下拉选项：[{ label, value }]，空 value 选项表示「使用当前」
  const [modelOptions, setModelOptions] = useState<{ label: string; value: string }[]>([]);
  const [modelLoading, setModelLoading] = useState(false);
  // 连接测试结果：null 表示未测试
  const [testResult, setTestResult] = useState<{
    available: boolean;
    currentModel?: string;
    error?: string;
  } | null>(null);
  const [testLoading, setTestLoading] = useState(false);
  // [2026-11-13] MiniMax-H3 ComfyUI 后端连通性测试 loading（Spec: integrate-minimax-h3-and-anima-image-models / Task 4.3）
  const [minimaxTestLoading, setMinimaxTestLoading] = useState(false);

  // 【重点标记 - AutoComplete 搜索词分离（2026-08-07）】
  // AutoComplete 的 filterOption 默认用输入框值（inputValue）过滤选项。
  // 当输入框有默认值（如 face_yolov8n.pt）时，filterOption 会用该值过滤，
  // 导致只显示完全匹配的 1 个选项（用户反馈"下拉只有一个模型"）。
  // 解决方案：分离「输入框值」与「搜索词」，onFocus 时清空搜索词（显示全部
  // 12 个选项），onSearch 时更新搜索词（按输入过滤）。filterOption={false}
  // 禁用 AutoComplete 内部过滤，改由 filteredAdModelOptions 手动过滤。
  const [adModelSearch, setAdModelSearch] = useState('');
  const filteredAdModelOptions = useMemo(() => {
    const search = adModelSearch.toLowerCase().trim();
    if (!search) return ADETAILER_MODEL_OPTIONS;
    return ADETAILER_MODEL_OPTIONS.filter((opt) =>
      (opt.value ?? '').toLowerCase().includes(search),
    );
  }, [adModelSearch]);

  // 监听模型类型，用于条件渲染（Spec: integrate-nl-driven-sd-models / Task 2）
  // modelType 默认 'sdxl'（初始渲染时 useWatch 返回 undefined 的兜底）
  const modelType = Form.useWatch('modelType', form) ?? 'sdxl';
  // [2026-10-23] 已删除 denoisingStrength 监听：它仅被 qwen-image-edit 警告使用，
  // 随该模型类型移除后已无消费方。表单字段本身仍正常渲染与提交。

  // 【重点标记 - Furry/拟人生物面部识别扩展（2026-08-07）】
  // 监听 adModel 用于条件渲染：
  // - YOLO-World 系列（文件名含 "world"）→ 显示「检测类别」输入框（ad_model_classes）
  // - Anzhc 系列（文件名以 "Anzhc" 开头）→ 显示下载提示 Alert
  const adModelValue = Form.useWatch('adModel', form) ?? 'face_yolov8n.pt';
  const isYoloWorldModel = (adModelValue as string).toLowerCase().includes('world');
  const isAnzhcModel = (adModelValue as string).startsWith('Anzhc');

  /**
   * 连接测试：调用主进程 sd:checkStatus，更新 testResult 状态。
   * 端点为空时给出警告，不发请求。
   */
  const handleTestConnection = useCallback(async () => {
    const endpoint = form.getFieldValue('endpoint');
    if (!endpoint || !endpoint.trim()) {
      message.warning('请先填写 SD WebUI 端点 URL');
      return;
    }

    setTestLoading(true);
    setTestResult(null);
    try {
      const result = await window.electronAPI.sd.checkStatus(endpoint.trim());
      setTestResult(result);
      if (result.available) {
        message.success(`连接成功，当前模型：${result.currentModel || '未知'}`);
      } else {
        message.error(`连接失败：${result.error || '未知错误'}`);
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '未知错误';
      setTestResult({ available: false, error: errorMsg });
      message.error(`连接测试异常：${errorMsg}`);
    } finally {
      setTestLoading(false);
    }
  }, [form]);

  /**
   * [2026-11-13] MiniMax-H3 连通性测试（Spec: integrate-minimax-h3-and-anima-image-models / Task 4.3）：
   * 用表单当前 minimaxComfyUrl（留空回退默认 8188）+ modelType='minimax-h3' 调 checkStatus，
   * 主进程探测 ComfyUI /system_stats 并回传 minimaxOnline。
   */
  const handleTestMinimaxConnection = useCallback(async () => {
    const raw = form.getFieldValue('minimaxComfyUrl');
    const comfyUrl = (typeof raw === 'string' ? raw.trim() : '') || 'http://127.0.0.1:8188';
    setMinimaxTestLoading(true);
    try {
      const result = await window.electronAPI.sd.checkStatus({
        endpoint: comfyUrl,
        modelType: 'minimax-h3',
        minimaxComfyUrl: comfyUrl,
      });
      const online = result?.minimaxOnline;
      if (online) {
        message.success(`MiniMax ComfyUI 后端在线：${comfyUrl}`);
      } else {
        const err = result?.error;
        message.error(`MiniMax ComfyUI 后端离线：${err || '未探测到 /system_stats，请确认 ComfyUI 已启动并开启 API'}`);
      }
    } catch (error) {
      message.error(`连通性测试异常：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      setMinimaxTestLoading(false);
    }
  }, [form]);

  /**
   * 拉取模型列表：调用主进程 sd:getModels，更新 modelOptions。
   * 拉取成功后弹出成功提示，失败时保留空列表（仅「使用当前」选项）。
   */
  const handleFetchModels = useCallback(async () => {
    const endpoint = form.getFieldValue('endpoint');
    if (!endpoint || !endpoint.trim()) {
      message.warning('请先填写 SD WebUI 端点 URL');
      return;
    }

    setModelLoading(true);
    try {
      const result = await window.electronAPI.sd.getModels(endpoint.trim());
      if (result.success && result.models.length > 0) {
        const options = result.models.map((m) => ({
          label: m.title,
          value: m.title,
        }));
        setModelOptions(options);
        message.success(`成功获取 ${result.models.length} 个模型`);
      } else {
        // 拉取失败时清空非「使用当前」选项，避免显示陈旧数据
        setModelOptions([]);
        message.warning(result.error || '未获取到模型列表，请确认 SD WebUI 已启动');
      }
    } catch (error) {
      setModelOptions([]);
      message.error(`获取模型列表失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      setModelLoading(false);
    }
  }, [form]);

  /**
   * 模型类型切换时自动填充推荐参数（Spec: integrate-nl-driven-sd-models / Task 2）
   * 根据 MODEL_TYPE_PRESETS 预设值更新 denoisingStrength/steps/cfgScale/sampler/adetailerEnabled/txt2img 尺寸。
   */
  const handleModelTypeChange = useCallback((value: string) => {
    const preset = MODEL_TYPE_PRESETS[value];
    if (preset) {
      form.setFieldsValue({
        denoisingStrength: preset.denoising,
        steps: preset.steps,
        cfgScale: preset.cfgScale,
        sampler: preset.sampler,
        adetailerEnabled: preset.adetailerEnabled,
        txt2imgWidth: preset.width,
        txt2imgHeight: preset.height,
      });
    }
  }, [form]);

  /**
   * 自动检测模型类型：读取当前模型名并推断类型（Spec: integrate-nl-driven-sd-models / Task 2）
   */
  const handleAutoDetect = useCallback(() => {
    const modelName = form.getFieldValue('model') || '';
    if (!modelName) {
      message.warning('请先选择模型，或点击「获取模型列表」');
      return;
    }
    const detected = detectModelTypeFromName(modelName);
    form.setFieldsValue({ modelType: detected });
    handleModelTypeChange(detected);
    message.success(`检测到模型类型：${detected}`);
  }, [form, handleModelTypeChange]);

  return (
    <Card
      title={
        <Space>
          <ApiOutlined />
          <span>Stable Diffusion 设置</span>
        </Space>
      }
      style={{ marginTop: 16 }}
    >
      <div
        style={{
          marginBottom: 16,
          padding: '12px 16px',
          background: 'rgba(99, 102, 241, 0.08)',
          borderRadius: '8px',
          border: '1px solid rgba(99, 102, 241, 0.2)',
        }}
      >
        <p style={{ margin: 0, fontSize: '13px', color: '#9ca3af' }}>
          用于角色卡 AI 表情生成（img2img）。需先启动 Stable Diffusion WebUI（推荐 Forge
          Neo）并以 <code style={{ background: 'rgba(255,255,255,0.1)', padding: '2px 6px', borderRadius: '4px' }}>--api</code>{' '}
          参数开启 API。默认端点 <code style={{ background: 'rgba(255,255,255,0.1)', padding: '2px 6px', borderRadius: '4px' }}>http://localhost:7860</code>。
        </p>
      </div>

      <Form form={form} layout="vertical">
        <Form.Item
          label="端点 URL"
          name="endpoint"
          tooltip="SD WebUI API 地址，例如 http://localhost:7860"
          rules={[{ required: true, message: '请输入端点 URL' }]}
        >
          <Input placeholder="http://localhost:7860" />
        </Form.Item>

        <Form.Item>
          <Space>
            <Button
              type="primary"
              icon={<SyncOutlined />}
              onClick={handleTestConnection}
              loading={testLoading}
            >
              连接测试
            </Button>
            <span style={{ color: '#666', fontSize: 12 }}>
              目标: {form.getFieldValue('endpoint') || '未设置'}
            </span>
          </Space>
        </Form.Item>

        {testResult && (
          <div style={{ marginBottom: 16 }}>
            <Alert
              message={testResult.available ? 'SD WebUI 连接成功' : 'SD WebUI 连接失败'}
              description={
                <div>
                  <p>
                    <strong>端点:</strong> {form.getFieldValue('endpoint') || 'N/A'}
                  </p>
                  <p>
                    <strong>当前模型:</strong>{' '}
                    {testResult.currentModel || '未知'}
                  </p>
                  {testResult.error && (
                    <p style={{ color: 'red', marginTop: 8, whiteSpace: 'pre-line' }}>
                      <strong>错误:</strong> {testResult.error}
                    </p>
                  )}
                </div>
              }
              type={testResult.available ? 'success' : 'error'}
              showIcon
              closable
              onClose={() => setTestResult(null)}
            />
          </div>
        )}

        <Form.Item
          label={
            <Space>
              <span>模型</span>
              <Tooltip title="选择 SD WebUI 中已加载的模型；选择「使用当前」则不切换模型，沿用 SD WebUI 当前 checkpoint">
                <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
              </Tooltip>
            </Space>
          }
          name="model"
          tooltip="留空表示使用 SD WebUI 当前已加载模型；如需切换，点击右侧按钮拉取可用模型列表"
        >
          <Select
            placeholder="选择模型或使用当前"
            allowClear
            options={[
              { label: '使用当前', value: '' },
              ...modelOptions,
            ]}
          />
        </Form.Item>

        <Form.Item>
          <Button
            icon={<SyncOutlined />}
            onClick={handleFetchModels}
            loading={modelLoading}
          >
            获取模型列表
          </Button>
        </Form.Item>

        {/* ===== 模型类型选择（Spec: integrate-nl-driven-sd-models / Task 2）===== */}
        <Form.Item
          label={
            <Space>
              <span>模型类型 (Model Type)</span>
              <Tooltip title="选择 SD 模型类型。不同类型使用不同的生成方式（txt2img/img2img）与推荐参数。点击「自动检测」根据模型名推断类型">
                <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
              </Tooltip>
            </Space>
          }
          name="modelType"
          tooltip="SDXL 使用 img2img + ADetailer（标签范式）；Qwen-Image-2.1 使用 txt2img（自然语言，需额外挂载文本编码器与 VAE）；Anima 使用 txt2img（标签范式，Forge 底模）；MiniMax-H3-Image 走 ComfyUI 后端（自然语言，不支持负面提示词）"
        >
          <Select
            placeholder="选择模型类型"
            onChange={handleModelTypeChange}
            options={[
              { label: 'SDXL (img2img + ADetailer)', value: 'sdxl' },
              { label: 'Qwen-Image-2.1 (txt2img, 自然语言)', value: 'qwen-image-2.1' },
              // [2026-11-13] Spec: integrate-minimax-h3-and-anima-image-models / Task 4.2 新增两引擎
              { label: 'Anima（标签控制，Forge 底模）', value: 'anima' },
              { label: 'MiniMax-H3-Image（自然语言，ComfyUI 后端）', value: 'minimax-h3' },
            ]}
          />
        </Form.Item>

        {/* [2026-10-23] 引擎切换影响范围说明（Spec: qwen-image-2-1-… / NFR-4「用户能看出当前使用的引擎」）
            该选择不只影响底层请求方式，还会让「角色卡素材管理」和「对话模式图片生成」两个功能
            整体切换提示词形态与界面（标签 ↔ 自然语言），必须让用户在选择处就能预期到。 */}
        <Form.Item>
          {/* [2026-11-13] 横幅由两值三元改为四引擎查表（ENGINE_BANNER） */}
          <Alert
            {...(ENGINE_BANNER[modelType] ?? ENGINE_BANNER['sdxl'])}
            showIcon
            style={{ marginTop: 4 }}
          />
        </Form.Item>

        <Form.Item>
          <Button
            icon={<SyncOutlined />}
            onClick={handleAutoDetect}
          >
            自动检测
          </Button>
        </Form.Item>

        {/* ===== [2026-11-13] Anima 专属设置（Spec: integrate-minimax-h3-and-anima-image-models / Task 4.2）=====
            选中 Anima 时显示底模文件名输入；留空表示由主进程使用内置缺省底模。 */}
        {modelType === 'anima' && (
          <Form.Item
            label={
              <Space>
                <span>Anima 底模（checkpoint）</span>
                <Tooltip title="生成前经 override_settings.sd_model_checkpoint 切换到该底模，填入 models/Stable-diffusion/Anima/ 下的完整文件名（如 novaFurryAM_v20.safetensors）；留空使用内置缺省">
                  <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                </Tooltip>
              </Space>
            }
            name="animaCheckpoint"
            tooltip="留空使用默认 molKeunMix_anima38B_denoiser-only-bf16.safetensors"
          >
            <Input placeholder="molKeunMix_anima38B_denoiser-only-bf16.safetensors" allowClear />
          </Form.Item>
        )}

        {/* ===== [2026-11-13] Anima 附加模块设置（Spec: integrate-minimax-h3-and-anima-image-models / Task 7.2）=====
            denoiser-only 底模无内嵌 VAE/文本编码器，必须经 forge_additional_modules 挂载；留空用主进程默认。 */}
        {modelType === 'anima' && (
          <Form.Item
            label={
              <Space>
                <span>Anima 附加模块</span>
                <Tooltip title="注入 override_settings.forge_additional_modules，逗号分隔文件名（VAE + 文本编码器）。缺省底模为 denoiser-only checkpoint，缺这两类模块会报「You do not have VAE state dict!」；仅在换用自定义模块文件名时填写，留空使用内置默认">
                  <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                </Tooltip>
              </Space>
            }
            name="animaAdditionalModules"
            tooltip="逗号分隔文件名；留空使用默认 qwen_image_vae.safetensors, qwen_3_8b.safetensors"
          >
            <Input placeholder="qwen_image_vae.safetensors,qwen_3_8b.safetensors" allowClear />
          </Form.Item>
        )}

        {/* ===== [2026-11-13] MiniMax-H3-Image 专属设置 ===== */}
        {modelType === 'minimax-h3' && (
          <>
            <Form.Item
              label="MiniMax ComfyUI 后端地址"
              name="minimaxComfyUrl"
              tooltip="MiniMax-H3-Image 的 ComfyUI API 地址，默认 http://127.0.0.1:8188"
            >
              <Input placeholder="http://127.0.0.1:8188" />
            </Form.Item>
            {/* [2026-11-13] 连通性测试按钮（Spec: integrate-minimax-h3-and-anima-image-models / Task 4.3）：
                按表单当前 minimaxComfyUrl 探测 ComfyUI /system_stats，成功/失败以 message 反馈 */}
            <Form.Item>
              <Button
                icon={<ApiOutlined />}
                onClick={handleTestMinimaxConnection}
                loading={minimaxTestLoading}
              >
                测试 MiniMax 后端连通性
              </Button>
            </Form.Item>
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              message="MiniMax-H3-Image 范式说明"
              description="自然语言提示词（与 Qwen 共用自然语言路由）；不支持负面提示词（传入将被静默丢弃）；采样固定 6 步 / CFG 1；输出尺寸按 32 像素对齐。"
            />
          </>
        )}

        {/* ===== txt2img 输出尺寸 ===== */}
        {/* [2026-11-13] 扩为四引擎后 qwen-image-2.1 / anima / minimax-h3 均为 txt2img（仅 SDXL 走 img2img）。 */}
        {modelType !== 'sdxl' && (
          <>
            <Form.Item
              label={
                <Space>
                  <span>txt2img 输出宽度</span>
                  <Tooltip title="txt2img 模式的输出图像宽度（像素）。qwen-image / flux2 推荐 1024">
                    <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                  </Tooltip>
                </Space>
              }
              name="txt2imgWidth"
              tooltip="64-2048，推荐 1024"
            >
              <InputNumber min={64} max={2048} step={64} style={{ width: '100%' }} placeholder="例如: 1024" />
            </Form.Item>

            <Form.Item
              label={
                <Space>
                  <span>txt2img 输出高度</span>
                  <Tooltip title="txt2img 模式的输出图像高度（像素）。qwen-image / flux2 推荐 1024">
                    <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                  </Tooltip>
                </Space>
              }
              name="txt2imgHeight"
              tooltip="64-2048，推荐 1024"
            >
              <InputNumber min={64} max={2048} step={64} style={{ width: '100%' }} placeholder="例如: 1024" />
            </Form.Item>
          </>
        )}

        <Form.Item
          label={
            <Space>
              <span>Denoising Strength（去噪强度）</span>
              <Tooltip title="0=不改变原图，1=完全重绘。SDXL 表情生成推荐 0.5-0.6">
                <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
              </Tooltip>
            </Space>
          }
          name="denoisingStrength"
          tooltip="0.1-1.0，步进 0.05。SDXL 推荐 0.55"
        >
          <Slider min={0.1} max={1.0} step={0.05} marks={{ 0.1: '0.1', 0.55: '0.55', 0.9: '0.9', 1.0: '1.0' }} />
        </Form.Item>

        {/* [2026-10-23] 已删除 qwen-image-edit 去噪强度警告：该模型类型已从选项中移除。 */}

        {/* [2026-11-14] MiniMax-H3 为 6 步蒸馏模型（工作流固定 euler/simple/6 步/CFG1），
            用户在此改 steps/CFG/采样器/调度器都不会生效——之前仍可编辑导致「设了 50 步但日志只有 6/6」的误解，
            故对这四项禁用并给出明确提示。 */}
        <Form.Item
          label="Steps（采样步数）"
          name="steps"
          tooltip="1-100，SDXL 推荐 28。步数越多细节越丰富但耗时越长"
          extra={modelType === 'minimax-h3' ? 'MiniMax-H3 为 6 步蒸馏模型，采样步数固定为 6，此项不生效' : undefined}
        >
          <InputNumber
            min={1}
            max={100}
            step={1}
            style={{ width: '100%' }}
            placeholder="例如: 28"
            disabled={modelType === 'minimax-h3'}
          />
        </Form.Item>

        <Form.Item
          label={
            <Space>
              <span>CFG Scale（提示词遵循度）</span>
              <Tooltip title="1-20，值越高越严格遵循提示词，但过高会导致画面过饱和。推荐 7">
                <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
              </Tooltip>
            </Space>
          }
          name="cfgScale"
          tooltip="1-20，推荐 7"
          extra={modelType === 'minimax-h3' ? 'MiniMax-H3 的 CFG 固定为 1（蒸馏模型），此项不生效' : undefined}
        >
          <InputNumber
            min={1}
            max={20}
            step={0.5}
            style={{ width: '100%' }}
            placeholder="例如: 7"
            disabled={modelType === 'minimax-h3'}
          />
        </Form.Item>

        <Form.Item
          label={
            <Space>
              <span>Sampling Method（采样器）</span>
              <Tooltip title="采样算法。SDXL 推荐 DPM++ 2M Karras（速度/质量平衡）或 DPM++ 2M SDE Karras（更高质量）。也可手动输入 SD WebUI 支持的其他采样器名">
                <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
              </Tooltip>
            </Space>
          }
          name="sampler"
          tooltip="SDXL 推荐 DPM++ 2M Karras。支持下拉选择或手动输入自定义采样器名"
          extra={modelType === 'minimax-h3' ? 'MiniMax-H3 采样器固定为 euler / simple，此项不生效' : undefined}
        >
          <AutoComplete
            options={SAMPLER_OPTIONS}
            placeholder="选择或输入采样器名"
            disabled={modelType === 'minimax-h3'}
            filterOption={(inputValue, option) =>
              (option?.value ?? '').toLowerCase().includes(inputValue.toLowerCase())
            }
            allowClear
          />
        </Form.Item>

        {/* 【重点标记 - 调度器 + CLIP Skip（2026-07-29）】 */}
        <Space style={{ display: 'flex', marginBottom: 8 }} align="start">
          <Form.Item
            label="调度器"
            name="scheduler"
            tooltip="Forge Neo 将采样器与调度器分离。Karras 适合大多数场景，Exponential 更快但细节略少"
            extra={modelType === 'minimax-h3' ? 'MiniMax-H3 调度器固定为 simple，此项不生效' : undefined}
            style={{ flex: 1, marginBottom: 0, minWidth: 200 }}
          >
            <AutoComplete
              options={SCHEDULER_OPTIONS}
              placeholder="选择调度器"
              disabled={modelType === 'minimax-h3'}
              allowClear
            />
          </Form.Item>
          <Form.Item
            label="CLIP Skip"
            name="clipSkip"
            tooltip="CLIP 停止层数。SD1.5 推荐 2，SDXL 推荐 1~2。通过 override_settings 注入"
            style={{ width: 120, marginBottom: 0 }}
          >
            <InputNumber
              min={1}
              max={12}
              style={{ width: '100%' }}
              disabled={modelType === 'minimax-h3'}
            />
          </Form.Item>
        </Space>

        {/* ADetailer 面部修复（仅 SDXL）/ NL 提示词模板（自然语言引擎）- Spec: integrate-nl-driven-sd-models / Task 2
            [2026-11-13] Anima 为标签范式（复用下方「正面提示词模板」），两者都不显示 */}
        {modelType === 'sdxl' ? (
          <Form.Item
            label={
              <Space>
                <span>ADetailer 面部修复</span>
                <Tooltip title="启用 ADetailer 对生成图像中的面部进行二次修复，提升面部细节与角色一致性。建议保持开启。下方「ADetailer 高级参数」可调整检测模型与修复参数">
                  <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                </Tooltip>
              </Space>
            }
            name="adetailerEnabled"
            valuePropName="checked"
            tooltip="启用后将在 img2img 后追加 ADetailer 面部修复，提升角色一致性"
          >
            <Switch />
          </Form.Item>
        ) : modelType === 'anima' ? null : (
          <Form.Item
            label={
              <Space>
                <span>NL 提示词模板</span>
                <Tooltip title="自然语言驱动的模型（Qwen-Image-2.1 / MiniMax-H3-Image）使用此模板构建提示词。支持 {traits}（角色视觉特征）与 {emotion}（情绪描述）两个占位符">
                  <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                </Tooltip>
              </Space>
            }
            name="nlPromptTemplate"
            tooltip="支持 {traits} 与 {emotion} 占位符。例如：A portrait of a character. {traits} The character has {emotion}, looking at the viewer."
          >
            <Input.TextArea
              rows={4}
              placeholder="使用 {traits} 与 {emotion} 标记位置。例如：A portrait of a character. {traits} The character has {emotion}, looking at the viewer. High quality, detailed."
            />
          </Form.Item>
        )}

        <Form.Item
          label={
            <Space>
              <span>正面提示词模板</span>
              <Tooltip title="支持 {traits} 与 {emotion} 两个占位符。{traits} 由角色视觉特征 tag 替换（如 white fur, dog girl），{emotion} 由情绪专用提示词替换。可在此输入角色外观 tag（如 1girl, silver hair, blue eyes），不再自动注入角色卡 description 长文本。留空使用默认模板">
                <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
              </Tooltip>
            </Space>
          }
          name="positivePromptTemplate"
          tooltip="支持 {traits} 与 {emotion} 两个占位符。例如：1girl, silver hair, {traits}, {emotion}, portrait, high quality"
        >
          <Input.TextArea
            rows={4}
            placeholder="使用 {traits} 与 {emotion} 标记位置。例如：1girl, silver hair, blue eyes, {traits}, {emotion}, portrait, looking at viewer, high quality, masterpiece"
          />
        </Form.Item>

        <Form.Item
          label={
            <Space>
              <span>自定义负面提示词</span>
              <Tooltip title="留空则使用 PromptBuilder 默认负面提示词。填写后将完全替换默认负面提示词">
                <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
              </Tooltip>
            </Space>
          }
          name="customNegativePrompt"
          tooltip="可选；留空使用默认负面提示词"
        >
          <Input.TextArea
            rows={4}
            placeholder="可选；留空则使用默认负面提示词。例如：lowres, bad anatomy, bad hands, text, error"
          />
        </Form.Item>

        {/* ===== ADetailer 高级参数（仅 SDXL 模型显示）- Spec: integrate-nl-driven-sd-models / Task 2 =====
         * 【重点标记 - ADetailer-Neo 兼容性 + 参数扩展】
         * 早期版本仅暴露 adetailerEnabled 开关，无检测模型/置信度/去噪强度等高级参数，
         * 且 ADetailer args 字段名错误（ad_inpaint_full_res / ad_dilation）导致 Neo 报错。
         * 此折叠面板暴露全套 ADetailer-Neo 支持的参数，字段名严格对齐
         * `extensions/ADetailer-Neo/lib_adetailer/args.py` 的 `ADetailerArgs` 定义。
         */}
        {modelType === 'sdxl' && (
        <Collapse
          ghost
          style={{ marginTop: 8, background: 'rgba(99, 102, 241, 0.04)', borderRadius: 8 }}
          items={[
            {
              key: 'adetailer-advanced',
              label: (
                <Space>
                  <SettingOutlined style={{ color: 'var(--color-primary, #6366f1)' }} />
                  <span style={{ fontWeight: 500 }}>ADetailer 高级参数</span>
                  <span style={{ fontSize: 12, color: '#9ca3af' }}>
                    （检测模型 / 置信度 / 去噪强度 / mask / 独立采样参数）
                  </span>
                </Space>
              ),
              children: (
                <>
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 16 }}
                    message="ADetailer-Neo 兼容性"
                    description="字段名严格对齐 ADetailer-Neo 的 ADetailerArgs 定义（extra=forbid）。检测模型决定面部/手部/全身检测；mask 参数控制修复区域；独立采样参数允许 ADetailer 使用与主图不同的 steps/CFG/sampler 获得更精细的面部修复。"
                  />

                  <Form.Item
                    label={
                      <Space>
                        <span>检测模型（ad_model）</span>
                        <Tooltip title="YOLO 模型检测人脸/手/全身；mediapipe 仅适合真实人脸。face_yolov8n.pt 速度快（默认），face_yolov8s.pt 精度更高">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adModel"
                    tooltip="face_yolov8n.pt 默认；face_yolov8s.pt 精度更高；hand_yolov8n.pt 手部；person_yolov8n-seg.pt 全身"
                  >
                    <AutoComplete
                      options={filteredAdModelOptions}
                      placeholder="选择或输入检测模型名"
                      onSearch={setAdModelSearch}
                      onFocus={() => setAdModelSearch('')}
                      filterOption={false}
                      allowClear
                    />
                  </Form.Item>

                  {/* 【重点标记 - YOLO-World 检测类别（2026-08-07）】仅 YOLO-World 系列模型显示 */}
                  {/* ad_model_classes 透传给 ultralytics_predict 的 classes 参数，实现零样本开放词汇检测 */}
                  {isYoloWorldModel && (
                    <Form.Item
                      label={
                        <Space>
                          <span>检测类别（ad_model_classes）</span>
                          <Tooltip title="仅 YOLO-World 模型生效。逗号分隔的文本提示，零样本检测任意对象。例如：furry face, anthro head, animal head, kemono face。留空则使用模型默认 COCO 80 类">
                            <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                          </Tooltip>
                        </Space>
                      }
                      name="adModelClasses"
                      tooltip="逗号分隔的检测类别文本提示，仅 YOLO-World 模型生效"
                    >
                      <Input.TextArea
                        rows={2}
                        placeholder="furry face, anthro head, animal head, kemono face（留空=使用默认 COCO 80 类）"
                      />
                    </Form.Item>
                  )}

                  {/* 【重点标记 - Anzhc 社区模型下载提示（2026-08-07）】仅选择 Anzhc 模型时显示 */}
                  {isAnzhcModel && (
                    <Alert
                      type="warning"
                      showIcon
                      style={{ marginBottom: 16 }}
                      message="此模型需手动下载"
                      description={
                        <div style={{ fontSize: 12 }}>
                          从 HuggingFace 下载：
                          <a
                            href="https://huggingface.co/Anzhc/Anzhcs_YOLOs"
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Anzhc/Anzhcs_YOLOs
                          </a>
                          <br />
                          下载后放入 SD WebUI 的 <code>models/adetailer/</code> 目录，文件名必须与上方完全一致。
                        </div>
                      }
                    />
                  )}

                  <Form.Item
                    label={
                      <Space>
                        <span>检测置信度（ad_confidence）</span>
                        <Tooltip title="0.0-1.0。越高越严格（只检测高置信度区域），越低越宽松（可能误检）。默认 0.3">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adConfidence"
                    tooltip="0.0-1.0，推荐 0.3。值越高越严格"
                  >
                    <Slider min={0} max={1} step={0.05} marks={{ 0: '0', 0.3: '0.3', 0.5: '0.5', 1: '1' }} />
                  </Form.Item>

                  <Form.Item
                    label={
                      <Space>
                        <span>面部修复去噪强度（ad_denoising_strength）</span>
                        <Tooltip title="0.0-1.0。ADetailer 局部修复的去噪强度，独立于主图 denoising。0.3-0.5 推荐范围，过高会导致面部失真">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adDenoisingStrength"
                    tooltip="0.0-1.0，推荐 0.4。独立于主图去噪强度"
                  >
                    <Slider min={0} max={1} step={0.05} marks={{ 0: '0', 0.4: '0.4', 0.7: '0.7', 1: '1' }} />
                  </Form.Item>

                  <Form.Item
                    label={
                      <Space>
                        <span>Mask 模糊（ad_mask_blur）</span>
                        <Tooltip title="mask 边缘模糊像素数（0-20）。平滑修复区域与原图的过渡，避免硬边。默认 4">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adMaskBlur"
                    tooltip="0-20 像素，默认 4"
                  >
                    <InputNumber min={0} max={20} step={1} style={{ width: '100%' }} placeholder="例如: 4" />
                  </Form.Item>

                  <Form.Item
                    label={
                      <Space>
                        <span>Mask 膨胀/腐蚀（ad_dilate_erode）</span>
                        <Tooltip title="像素。正值膨胀（扩大修复区域），负值腐蚀（缩小）。默认 4。扩大可确保面部边缘完全覆盖">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adDilateErode"
                    tooltip="正值膨胀，负值腐蚀，默认 4"
                  >
                    <InputNumber min={-20} max={20} step={1} style={{ width: '100%' }} placeholder="例如: 4" />
                  </Form.Item>

                  <Form.Item
                    label={
                      <Space>
                        <span>仅修复 Mask 区域（ad_inpaint_only_masked）</span>
                        <Tooltip title="开启后仅对检测到的 mask 区域进行高分辨率修复，再融合回原图。关闭则对全图重绘（速度慢、可能改变背景）。建议开启">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adInpaintOnlyMasked"
                    valuePropName="checked"
                    tooltip="开启=局部高分辨率修复（推荐）；关闭=全图重绘"
                  >
                    <Switch />
                  </Form.Item>

                  <Form.Item
                    label={
                      <Space>
                        <span>Mask Padding（ad_inpaint_only_masked_padding）</span>
                        <Tooltip title="像素。仅 ad_inpaint_only_masked=true 时生效。mask 外扩 padding 后再修复，确保边缘自然融合。默认 32">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adInpaintOnlyMaskedPadding"
                    tooltip="0-128 像素，默认 32"
                  >
                    <InputNumber min={0} max={128} step={1} style={{ width: '100%' }} placeholder="例如: 32" />
                  </Form.Item>

                  <Alert
                    type="info"
                    showIcon
                    style={{ margin: '16px 0' }}
                    message="独立采样参数（可选）"
                    description="开启后 ADetailer 使用独立的修复尺寸/步数/CFG/采样器，可获得更精细的面部修复效果。关闭则沿用主图参数。"
                  />

                  <Form.Item
                    label={
                      <Space>
                        <span>使用独立修复尺寸（ad_use_inpaint_width_height）</span>
                        <Tooltip title="开启后 ADetailer 在指定尺寸（ad_inpaint_width/height）下修复面部，再缩放回原图。可提升面部细节">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adUseInpaintWidthHeight"
                    valuePropName="checked"
                    tooltip="开启后使用独立的修复尺寸"
                  >
                    <Switch />
                  </Form.Item>

                  <Form.Item
                    label="修复宽度（ad_inpaint_width）"
                    name="adInpaintWidth"
                    tooltip="ADetailer 修复区域宽度，默认 512"
                  >
                    <InputNumber min={64} max={2048} step={64} style={{ width: '100%' }} placeholder="例如: 512" />
                  </Form.Item>

                  <Form.Item
                    label="修复高度（ad_inpaint_height）"
                    name="adInpaintHeight"
                    tooltip="ADetailer 修复区域高度，默认 512"
                  >
                    <InputNumber min={64} max={2048} step={64} style={{ width: '100%' }} placeholder="例如: 512" />
                  </Form.Item>

                  <Form.Item
                    label={
                      <Space>
                        <span>使用独立步数（ad_use_steps）</span>
                        <Tooltip title="开启后 ADetailer 使用独立的采样步数（ad_steps），可获得更精细的面部细节">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adUseSteps"
                    valuePropName="checked"
                    tooltip="开启后使用独立的步数"
                  >
                    <Switch />
                  </Form.Item>

                  <Form.Item
                    label="独立步数（ad_steps）"
                    name="adSteps"
                    tooltip="1-150，默认 20。ADetailer 局部修复步数"
                  >
                    <InputNumber min={1} max={150} step={1} style={{ width: '100%' }} placeholder="例如: 20" />
                  </Form.Item>

                  <Form.Item
                    label={
                      <Space>
                        <span>使用独立 CFG（ad_use_cfg_scale）</span>
                        <Tooltip title="开启后 ADetailer 使用独立的 CFG（ad_cfg_scale）。面部修复通常用较低 CFG（4.0）避免过饱和">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adUseCfgScale"
                    valuePropName="checked"
                    tooltip="开启后使用独立的 CFG"
                  >
                    <Switch />
                  </Form.Item>

                  <Form.Item
                    label="独立 CFG（ad_cfg_scale）"
                    name="adCfgScale"
                    tooltip="1.0-24.0，默认 4.0。ADetailer 局部修复 CFG"
                  >
                    <InputNumber min={1} max={24} step={0.5} style={{ width: '100%' }} placeholder="例如: 4.0" />
                  </Form.Item>

                  <Form.Item
                    label={
                      <Space>
                        <span>使用独立采样器（ad_use_sampler）</span>
                        <Tooltip title="开启后 ADetailer 使用独立的采样器（ad_sampler）。面部修复可用更精细的采样器如 DPM++ SDE Karras">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="adUseSampler"
                    valuePropName="checked"
                    tooltip="开启后使用独立的采样器"
                  >
                    <Switch />
                  </Form.Item>

                  <Form.Item
                    label="独立采样器（ad_sampler）"
                    name="adSampler"
                    tooltip="默认 'Use same sampler' 沿用主采样器。可手动输入其他采样器名"
                  >
                    <AutoComplete
                      options={SAMPLER_OPTIONS}
                      placeholder="Use same sampler 或输入采样器名"
                      filterOption={(inputValue, option) =>
                        (option?.value ?? '').toLowerCase().includes(inputValue.toLowerCase())
                      }
                      allowClear
                    />
                  </Form.Item>

                  {/* 【重点标记 - ADetailer 面部修复专用参数（2026-07-29 源码核验）】 */}
                  {/* 源码：ADetailer-Neo args.py:50/78/79 */}
                  <Form.Item
                    label="ADetailer 独立负面提示词（ad_negative_prompt）"
                    name="adNegativePrompt"
                    tooltip="ADetailer 面部修复专用负面提示词。留空则沿用主负面提示词。可针对性优化面部，如 'deformed, distorted, disfigured, bad face, wrong anatomy'"
                  >
                    <Input.TextArea
                      rows={2}
                      placeholder="留空则沿用主负面提示词。例如：deformed, distorted, bad face, wrong anatomy"
                    />
                  </Form.Item>
                  <Space style={{ display: 'flex', marginBottom: 8 }} align="start">
                    <Form.Item
                      label="启用独立噪声倍率"
                      name="adUseNoiseMultiplier"
                      valuePropName="checked"
                      tooltip="开启后使用独立的 ADetailer 噪声倍率，控制面部修复细节丰富度"
                      style={{ marginBottom: 0 }}
                    >
                      <Switch />
                    </Form.Item>
                    <Form.Item
                      label="噪声倍率（ad_noise_multiplier）"
                      name="adNoiseMultiplier"
                      tooltip="0.5-1.5。增大可增加面部细节，但过高可能引入噪声。默认 1.0"
                      style={{ flex: 1, marginBottom: 0, minWidth: 200 }}
                    >
                      <InputNumber min={0.5} max={1.5} step={0.05} style={{ width: '100%' }} />
                    </Form.Item>
                  </Space>
                </>
              ),
            },
          ]}
        />
      )}

        {/* ===== 角色一致性（仅 SDXL 模型显示）- Spec: implement-sdxl-character-consistency-pipeline / Task 5 =====
         * [2026-10-30] 参考图经 IP-Adapter Plus（CLIP 图像嵌入）作为条件注入，锁定五官/服饰/画风；
         * 本方案不使用 InsightFace 系人脸检测（兽人/拟人角色不适用）。
         * 本机缺少 SDXL 版模型时主进程自动降级为固定 seed + 特征 tag，前端只提示、不阻断生成。
         */}
        {modelType === 'sdxl' && (
        <Collapse
          ghost
          style={{ marginTop: 8, background: 'rgba(99, 102, 241, 0.04)', borderRadius: 8 }}
          items={[
            {
              key: 'consistency',
              label: (
                <Space>
                  <SettingOutlined style={{ color: 'var(--color-primary, #6366f1)' }} />
                  <span style={{ fontWeight: 500 }}>角色一致性（SDXL）</span>
                  <span style={{ fontSize: 12, color: '#9ca3af' }}>
                    （参考图 IP-Adapter / 权重；场景预设随生成功能内置）
                  </span>
                </Space>
              ),
              children: (
                <>
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 16 }}
                    message="角色一致性默认关闭"
                    description="实测开启后画风 / 颜色 / 人物相似度反而下降，因此不再默认注入。需要时请在素材生成弹窗里手动打开「角色一致性」，普通出图保持原有的纯提示词行为。本机若缺少 SDXL 版 IP-Adapter（如 ip-adapter-plus_sdxl_vit-h.safetensors）或 ControlNet 模型，主进程会自动降级为固定 seed + 特征 tag。模型清单与放置位置见 docs/SDXL角色一致性方案.md §6。"
                  />

                  <Form.Item
                    label={
                      <Space>
                        <span>IP-Adapter 权重</span>
                        <Tooltip title="0.55~0.85 常用；>0.85 会锁死姿势构图，<0.5 基本不生效">
                          <QuestionCircleOutlined style={{ color: '#999', cursor: 'pointer' }} />
                        </Tooltip>
                      </Space>
                    }
                    name="consistencyWeight"
                    tooltip="0.55~0.85 常用；>0.85 会锁死姿势构图，<0.5 基本不生效"
                  >
                    <Slider min={0.3} max={1.0} step={0.05} marks={{ 0.3: '0.3', 0.7: '0.7', 1.0: '1.0' }} />
                  </Form.Item>
                </>
              ),
            },
          ]}
        />
      )}

        {/* ===== Hires.fix 高分辨率修复参数（2026-07-29 新增）===== */}
        <Collapse
          style={{ marginTop: 16 }}
          items={[
            {
              key: 'hires-fix',
              label: <span style={{ fontWeight: 500 }}>Hires.fix 修复与放大</span>,
              children: (
                <>
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 16 }}
                    message="Hires.fix 高分辨率修复"
                    description="启用后生成的图片会经过第二轮高分辨率放大修复，提升细节和画质。默认 Upscaler=Latent，Steps=50。其他参数沿用 webui-forge-neo 默认值。"
                  />
                  <Form.Item
                    label="启用 Hires.fix"
                    name="hrFixEnabled"
                    valuePropName="checked"
                    tooltip="默认开启。启用后生成的图片会经过第二轮高分辨率放大修复"
                  >
                    <Switch />
                  </Form.Item>
                  <Form.Item
                    label="放大器（hr_upscaler）"
                    name="hrUpscaler"
                    tooltip="高分辨率修复使用的放大算法。Latent=在潜空间放大（推荐，细节更丰富）；其他如 Lanczos/ESRGAN_4x 等为像素空间放大"
                  >
                    <Select
                      options={[
                        { label: 'Latent（推荐）', value: 'Latent' },
                        { label: 'Latent (antialiased)', value: 'Latent (antialiased)' },
                        { label: 'None', value: 'None' },
                        { label: 'Lanczos', value: 'Lanczos' },
                        { label: 'Nearest', value: 'Nearest' },
                        { label: 'ESRGAN_4x', value: 'ESRGAN_4x' },
                        { label: 'R-ESRGAN 4x+', value: 'R-ESRGAN 4x+' },
                        { label: 'R-ESRGAN 4x+ Anime6B', value: 'R-ESRGAN 4x+ Anime6B' },
                        { label: 'SwinIR 4x', value: 'SwinIR 4x' },
                      ]}
                      placeholder="选择放大器"
                    />
                  </Form.Item>
                  <Form.Item
                    label={
                      <span>
                        Hires Steps
                        <Tooltip title="高分辨率修复的采样步数，默认 50。步数越高细节越丰富但生成越慢">
                          <QuestionCircleOutlined style={{ marginLeft: 4 }} />
                        </Tooltip>
                      </span>
                    }
                    name="hrSteps"
                  >
                    <InputNumber min={1} max={150} style={{ width: '100%' }} placeholder="50" />
                  </Form.Item>
                  <Form.Item
                    label={
                      <span>
                        放大倍数（hr_scale）
                        <Tooltip title="图片放大倍数，默认 2.0。1.5=放大1.5倍，2.0=放大2倍">
                          <QuestionCircleOutlined style={{ marginLeft: 4 }} />
                        </Tooltip>
                      </span>
                    }
                    name="hrScale"
                  >
                    <InputNumber min={1} max={4} step={0.1} style={{ width: '100%' }} placeholder="2.0" />
                  </Form.Item>
                  <Form.Item
                    label={
                      <span>
                        去噪强度（hr_denoising_strength）
                        <Tooltip title="高分辨率修复的去噪强度（0-1），默认 0.55。0=不改变原图，1=完全重绘">
                          <QuestionCircleOutlined style={{ marginLeft: 4 }} />
                        </Tooltip>
                      </span>
                    }
                    name="hrDenoisingStrength"
                  >
                    <Slider min={0} max={1} step={0.05} />
                  </Form.Item>
                  <Form.Item
                    label="Hires 提示词（可选）"
                    name="hrPrompt"
                    tooltip="高分辨率修复第二轮使用的提示词。留空则沿用第一轮 prompt"
                  >
                    <Input.TextArea
                      rows={2}
                      placeholder="留空则沿用第一轮提示词"
                    />
                  </Form.Item>
                  <Form.Item
                    label="Hires 负面提示词（可选）"
                    name="hrNegativePrompt"
                    tooltip="高分辨率修复第二轮使用的负面提示词。留空则沿用第一轮"
                  >
                    <Input.TextArea
                      rows={2}
                      placeholder="留空则沿用第一轮负面提示词"
                    />
                  </Form.Item>
                  {/* 【重点标记 - Hires 高质量参数（2026-07-29）】 */}
                  <Space style={{ display: 'flex', marginBottom: 8 }} align="start">
                    <Form.Item
                      label="Hires CFG"
                      name="hrCfg"
                      tooltip="Hires 第二轮 CFG。Forge Neo 默认 1.0（不使用负提示），设为 5~7 显著提升细节"
                      style={{ width: 120, marginBottom: 0 }}
                    >
                      <InputNumber min={1} max={30} step={0.5} style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item
                      label="Hires 采样器"
                      name="hrSamplerName"
                      tooltip="Hires 第二轮独立采样器（默认 DPM++ 2M SDE）"
                      style={{ flex: 1, marginBottom: 0, minWidth: 180 }}
                    >
                      <AutoComplete
                        options={SAMPLER_OPTIONS}
                        placeholder="Hires 采样器"
                        allowClear
                      />
                    </Form.Item>
                    <Form.Item
                      label="Hires 调度器"
                      name="hrScheduler"
                      tooltip="Hires 第二轮独立调度器（默认 Karras）"
                      style={{ width: 150, marginBottom: 0 }}
                    >
                      <AutoComplete
                        options={SCHEDULER_OPTIONS}
                        placeholder="Hires 调度器"
                        allowClear
                      />
                    </Form.Item>
                  </Space>
                  {/* img2img 噪声参数 */}
                  <Space style={{ display: 'flex', marginBottom: 8 }} align="start">
                    <Form.Item
                      label="img2img 额外噪声"
                      name="img2imgExtraNoise"
                      tooltip="img2img 降采样后添加的微量噪声（0~1），>0 增加细节丰富度"
                      style={{ width: 160, marginBottom: 0 }}
                    >
                      <InputNumber min={0} max={1} step={0.01} style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item
                      label="初始噪声倍率"
                      name="initialNoiseMultiplier"
                      tooltip="添加到 init_images 的噪声倍率（0~1.5），略 >1 可增加细节"
                      style={{ width: 160, marginBottom: 0 }}
                    >
                      <InputNumber min={0} max={1.5} step={0.05} style={{ width: '100%' }} />
                    </Form.Item>
                  </Space>
                </>
              ),
            },
            {
              key: 'img2img-hires-mode',
              label: <span style={{ fontWeight: 500 }}>img2img 高清模式</span>,
              children: (
                <>
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="img2img 高清修复方案"
                    description="Forge Neo 的 img2img 不支持 Hires.fix，通过以下两种替代方案实现高清修复效果。两种方案均启用 ADetailer 面部修复。"
                  />
                  <Form.Item label="高清模式" name="img2imgHiresMode">
                    <Radio.Group>
                      <Radio value="direct">直接高分辨率（1024 一步生成）</Radio>
                      <Radio value="two-step">两步放大（768 生成 → 1024 修复）</Radio>
                    </Radio.Group>
                  </Form.Item>
                  <Alert
                    type="success"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="参数已针对高性能显卡优化"
                    description="直接模式：1024 分辨率 + 30 步 + ADetailer 1024×1024 面部修复。两步模式：第一步 768/30步 → 第二步 1024/20步低降噪放大 + ADetailer 1024×1024。"
                  />
                </>
              ),
            },
          ]}
        />
      </Form>
    </Card>
  );
});

SDWebuiSettings.displayName = 'SDWebuiSettings';

export default SDWebuiSettings;
