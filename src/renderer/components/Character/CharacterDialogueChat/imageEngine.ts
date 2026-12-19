/**
 * 图片生成引擎判定（渲染层入口）。
 *
 * 归一与范式判定已收敛到 `src/shared/utils/imageEngine.ts`，由渲染层与主进程共用，
 * 避免两端规则漂移（曾出现渲染层仍把旧 qwen-image 映射为 2.1、主进程按 SDXL 处理）。
 */
export {
  normalizeImageEngine,
  isQwenImageEngine,
  isNaturalLanguageEngine,
  describeImageEngine,
  describeImageEngineParadigm,
} from '../../../../shared/utils/imageEngine';
export type { ImageEngineType } from '../../../../shared/utils/imageEngine';
