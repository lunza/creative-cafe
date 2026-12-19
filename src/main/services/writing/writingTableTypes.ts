/**
 * 写作模式表格模板结构类型。
 *
 * 原先复用记忆中心的 `memory/tableTemplateService` 类型；
 * 记忆表格下线后独立到写作域，写作管线不再依赖记忆中心任何模块。
 */
export interface TableTemplate {
  id: string;
  name: string;
  description: string;
  sheets: TableSheet[];
  createdAt: string;
  updatedAt: string;
  version: string;
}

export interface TableSheet {
  name: string;
  description: string;
  headers: string[];
  order: number;
}
