import { WritingStyle } from '../types/writing.types';

export const WRITING_STYLE_LABELS: Record<WritingStyle, string> = {
  [WritingStyle.RELAXED]: '轻松',
  [WritingStyle.SERIOUS]: '严肃',
  [WritingStyle.HUMOROUS]: '幽默',
  [WritingStyle.SUSPENSEFUL]: '悬疑',
  [WritingStyle.ROMANTIC]: '浪漫',
  [WritingStyle.EPIC]: '史诗',
  [WritingStyle.DETAILED]: '细节'
};

export const AUTO_SAVE_DELAY = 500;

export const AI_SPLIT_TIMEOUT = 300000;
export const AI_MERGE_TIMEOUT = 300000;
export const AI_CHECK_TIMEOUT = 300000;
