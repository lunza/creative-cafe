/**
 * [2026-11-10] 结算表算术自检（发布前兜底）。
 *
 * 背景（真实会话取证 `appData/data/groupchat/gc-1794248543615-wa0mam.json` 第 3 轮）：
 * 上一轮资金 230，本轮 note 写「保罗: 200-15 / 克莱尔: +75 / 每日开销: -50」，
 * 正确结果应是 **440 / +210**，模型却写 **410 / +180**，且 410 = 230+180 自洽 ——
 * 光看当前值看不出错，只有把 note 里的金额求和才能发现。
 * 此前整条链路（`normalizeSettlement` → `validateReport` → `routeReport`）都把
 * `value`/`change` 当自由文本，零校验。
 *
 * 设计约束：
 * - 领域层纯函数，零副作用；只报告问题，**不改写模型文本**（显示文本归提示词 Owner）；
 * - 宁可漏报不可误报：解析不确定（复合值 `5/5`、百分比、日期）一律跳过；
 * - 金额行的 note 求和只在「≥2 个数字且至少一个带显式正负号」时启用，
 *   避免把「两人工作各得100」这类概括当成 `+100` 误报。
 */
import type { SettlementRow } from './judgeProtocol';

/** 一条结算表问题（结构对齐 `effectValidator.RejectedItem`，可直接回灌 L1 修复）。 */
export interface SettlementCheckIssue {
  /** 可定位路径，如 `settlement.rows[2].change` */
  path: string;
  /** 中文原因（可直接展示 / 回灌模型） */
  reason: string;
}

/** 复合值（`5/5`、`50%`）不参与算术判定。 */
const COMPOSITE_VALUE = /[/／%％]/;

/** 金额类结算项（只有这些行的 note 金额会被求和校验）。 */
const MONEY_ITEM = /资金|现金|余额|债务|欠款|金额|美元|金币|存款/;

/** 允许的纯数值文本（去符号后）。 */
const PLAIN_NUMBER = /^[+-]?\d+(?:\.\d+)?$/;

/** 从文本里抽取的金额片段。 */
interface AmountToken {
  value: number;
  /** 是否带显式正负号（`200` 不算，`-15` / `+75` 算） */
  explicitSign: boolean;
}

/** 去掉 markdown 强调、千分位逗号与多余空白（保留正负号与小数点）。 */
function normalizeCell(text: string | undefined): string {
  return String(text ?? '')
    .replace(/\*\*/g, '')
    .replace(/[，,]/g, '')
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 去掉货币符号/单位，便于数字解析。 */
function stripCurrency(text: string): string {
  return text.replace(/美元|人民币|金币|元|\$/g, ' ');
}

/**
 * 解析一个「纯数字」单元格。
 *
 * 返回 `undefined` 表示**不参与校验**（复合值 / 日期 / 文本 / 百分比），
 * 调用方应静默跳过而不是报错。
 */
export function parseSettlementNumber(text: string | undefined): number | undefined {
  const raw = stripCurrency(normalizeCell(text)).replace(/\s+/g, '');
  if (!raw) return undefined;
  if (COMPOSITE_VALUE.test(raw)) return undefined;
  if (!PLAIN_NUMBER.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/** 结算项名归一化（用于跨轮匹配同一行）。 */
function normalizeItemName(text: string): string {
  return normalizeCell(text).replace(/\s+/g, '');
}

/** 从一段文本里按出现顺序抽金额（`200-15` 视为 `200` 与 `-15`）。 */
function extractAmounts(text: string): AmountToken[] {
  const tokens: AmountToken[] = [];
  const pattern = /([+-]?)(\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const value = Number(match[2]);
    if (!Number.isFinite(value)) continue;
    tokens.push({ value: match[1] === '-' ? -value : value, explicitSign: match[1] !== '' });
  }
  return tokens;
}

/**
 * 把 note 里的金额求和（仅金额行使用）。
 *
 * 返回 `undefined` = 不做判定（没有金额、只有 1 个数字、或全为不带符号的概括）。
 * 含 `=` / `＝` 时以等号右侧的单个数字为期望值（覆盖「100+100=200」写法）。
 */
export function sumSignedAmounts(note: string | undefined): number | undefined {
  const text = stripCurrency(normalizeCell(note));
  if (!text) return undefined;

  const equalIndex = Math.max(text.lastIndexOf('='), text.lastIndexOf('＝'));
  if (equalIndex >= 0) {
    const rhs = extractAmounts(text.slice(equalIndex + 1));
    if (rhs.length === 1) return rhs[0].value;
  }

  const tokens = extractAmounts(text);
  if (tokens.length < 2) return undefined;
  if (!tokens.some((token) => token.explicitSign)) return undefined;

  const sum = tokens.reduce((total, token) => total + token.value, 0);
  return Number.isFinite(sum) ? Math.round(sum * 100) / 100 : undefined;
}

/**
 * 解析「上一轮结算表」Markdown（`**第 N 轮结算**` + 表格）。
 *
 * 解析失败 / 无表格 → 返回空 Map（调用方据此跳过跨轮比对并 warn，不误报）。
 */
export function parseSettlementTable(
  text: string | undefined,
): Map<string, { value?: number; change?: number }> {
  const table = new Map<string, { value?: number; change?: number }>();
  if (typeof text !== 'string' || !text.trim()) return table;

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 2) continue;
    const key = normalizeItemName(cells[0]);
    if (!key || key === '结算项' || /^[-: ]+$/.test(key)) continue;
    table.set(key, {
      value: parseSettlementNumber(cells[1]),
      change: parseSettlementNumber(cells[2]),
    });
  }

  return table;
}

/** 浮点容差比较（金额与整数为主，留一点小数余量）。 */
function isClose(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-6;
}

/**
 * 结算表算术自检。
 *
 * 两类判定：
 * 1. **跨轮累加**：上一轮同名项存在解析得到的 `value` 时，要求 `prev + change === value`；
 * 2. **金额行与说明一致**：`item` 命中金额词时，`note` 中金额之和必须等于 `change`
 *    （本会话第 3 轮 note 得 +210 而 change 写 +180 → 必须报出）。
 *
 * 其余情况（复合值、日期、概率、无法解析）一律跳过。
 *
 * @param previousSettlement 上一轮结算表原文（`kind==='settlement'` 消息内容）
 * @param rows 本轮 `settlement.rows`
 */
export function checkSettlementRows(
  previousSettlement: string | undefined,
  rows: SettlementRow[] | undefined,
): SettlementCheckIssue[] {
  const issues: SettlementCheckIssue[] = [];
  if (!Array.isArray(rows) || rows.length === 0) return issues;

  const previous = parseSettlementTable(previousSettlement);

  rows.forEach((row, index) => {
    if (!row || typeof row.item !== 'string') return;
    const path = `settlement.rows[${index}].change`;
    const change = parseSettlementNumber(row.change);
    if (change === undefined) return;

    const value = parseSettlementNumber(row.value);
    if (value !== undefined) {
      const previousValue = previous.get(normalizeItemName(row.item))?.value;
      if (typeof previousValue === 'number' && !isClose(previousValue + change, value)) {
        issues.push({
          path,
          reason:
            `结算表「${row.item}」当前值 ${value} 与上一轮 ${previousValue} + 本轮变化 ${change}` +
            `（= ${previousValue + change}）不一致`,
        });
      }
    }

    if (MONEY_ITEM.test(row.item)) {
      const expected = sumSignedAmounts(row.note);
      if (expected !== undefined && !isClose(expected, change)) {
        issues.push({
          path,
          reason: `结算表「${row.item}」本轮变化 ${change} 与说明里的金额合计 ${expected} 不一致`,
        });
      }
    }
  });

  return issues;
}
