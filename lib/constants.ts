export const TEAM_OPTIONS = [
  "重装",
  "步兵",
  "哨兵",
  "无人机",
  "飞镖",
  "雷达",
  "通用",
] as const;

// 暂时关闭采购预算与处理拖延看板，保留配置和业务数据。
export const PROCUREMENT_BUDGET_BOARD_ENABLED = false;
export const PROCUREMENT_DELAY_BOARD_ENABLED = false;

export const TECH_GROUP_OPTIONS = [
  "机械",
  "硬件",
  "电控",
  "算法",
  "宣运",
  "通用",
] as const;

export type TeamOption = (typeof TEAM_OPTIONS)[number];
export type TechGroupOption = (typeof TECH_GROUP_OPTIONS)[number];

export function normalizeTechGroupName(value: string): string {
  return value.trim() === "宣运技术组" ? "宣运" : value.trim();
}

/** 验收清单 Word 模板单次生成上限（超出会自动扩行，直至该值） */
export const MAX_REIMBURSEMENT_LIST_ROWS = 200;

/** 预算池 Excel 单次导入行数上限 */
export const MAX_BUDGET_POOL_IMPORT_ROWS = 300;

/** 验收标准导入任务单次行数上限 */
export const MAX_TASK_IMPORT_ROWS = 100;
