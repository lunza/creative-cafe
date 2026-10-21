/**
 * 表格快照恢复（memory:restoreTableFromSnapshot）核心逻辑单元测试
 *
 * 验证目标（Task 5.2）：
 * 1. 从快照文件读取数据并写回当前表格
 * 2. 快照文件不存在时返回错误
 * 3. 数据格式正确性
 *
 * Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 7 ——
 * 表格快照恢复写回已改道 SQLite（memoryTableStore.save 整表事务替换），
 * 本测试同步更新：快照读取仍走 fs（版本链快照文件保持 JSON），写回断言改为
 * memoryTableStore.save 的调用参数。
 *
 * 测试策略：
 * - 将 handler 核心逻辑提取为独立函数 restoreTableFromSnapshot 进行测试
 * - vi.mock fs（sync）使快照文件读取走 mock
 * - vi.mock MemoryTableStore 使写回走内存 mock
 * - vi.mock appPath 返回固定路径，避免 Electron 依赖
 * - 每次测试前重置 mock 状态
 *
 * ⚠️ 说明（SubTask 5.3）：
 * 「卷回到输入框」完整流程需要运行完整的 Electron 应用与 AI 引擎，
 * 无法在单元测试环境中执行，需按手动测试步骤验证（见文件末尾注释）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ============ Mock fs（sync，仅快照读取使用）============
const mockFs = vi.hoisted(() => {
  const store = new Map<string, string>();

  return {
    existsSync: vi.fn((path: string) => store.has(path)),
    readFileSync: vi.fn((path: string) => {
      const content = store.get(path);
      if (content === undefined) throw new Error(`ENOENT: ${path}`);
      return content;
    }),
    writeFileSync: vi.fn((path: string, content: string) => {
      store.set(path, content);
    }),
    mkdirSync: vi.fn(() => {}),
    // 测试辅助
    __reset: () => store.clear(),
    __getFile: (path: string): string | undefined => store.get(path),
    __hasFile: (path: string): boolean => store.has(path),
    __setFile: (path: string, content: string) => store.set(path, content),
  };
});

vi.mock('fs', () => ({
  ...mockFs,
  default: { ...mockFs },
}));

// ============ Mock MemoryTableStore（Task 7 表格 SQLite 化写回）============
const mockStore = vi.hoisted(() => ({
  save: vi.fn(),
}));

vi.mock('../../services/memory/MemoryTableStore', () => ({
  memoryTableStore: {
    save: mockStore.save,
  },
}));

// ============ Mock appPath ============
vi.mock('../../utils/appPath', () => ({
  getUserDataPath: vi.fn(() => '/fake/userdata'),
}));

// ============ 导入依赖 ============
import path from 'path';
import { getUserDataPath } from '../../utils/appPath';
import fs from 'fs';
import { memoryTableStore } from '../../services/memory/MemoryTableStore';

// ============ 被测试函数（与 memory:restoreTableFromSnapshot handler 逻辑一致）============
function restoreTableFromSnapshot(
  chatId: string,
  versionLinkId: string
): { success: boolean; sheets?: string[]; headers?: Record<string, string[]>; data?: Record<string, any[]>; error?: string } {
  try {
    const safeChatId = chatId.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
    const userDataPath = getUserDataPath();

    // 构建快照文件路径
    const snapshotPath = path.join(userDataPath, 'data', 'memories', 'chats', safeChatId, 'versions', 'table', `${versionLinkId}.json`);

    if (!fs.existsSync(snapshotPath)) {
      return { success: false, error: '表格快照不存在' };
    }

    // 读取快照数据
    const snapshotContent = fs.readFileSync(snapshotPath, 'utf8');
    const snapshotData = JSON.parse(snapshotContent);

    const sheets: string[] = snapshotData.sheets || [];
    const headers: Record<string, string[]> = snapshotData.headers || {};
    const data: Record<string, any[]> = snapshotData.data || {};

    // Spec: add-state-version-rollback-and-tag-effect-abstraction / Task 7 —— 快照恢复写回改道 SQLite（整表事务替换）
    memoryTableStore.save(chatId, { sheets, headers, data, sheetDescriptions: {} });

    return { success: true, sheets, headers, data };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { success: false, error: errorMessage };
  }
}

const USER_DATA_PATH = '/fake/userdata';

describe('restoreTableFromSnapshot', () => {
  beforeEach(() => {
    mockFs.__reset();
    vi.clearAllMocks();
  });

  // ========== 1. 成功恢复 ==========
  describe('Successful restore', () => {
    it('should restore table data from snapshot file and write back to SQLite store', () => {
      const chatId = 'chat-123';
      const versionLinkId = 'v20260817_120000_abc123';
      const safeChatId = 'chat-123';

      // 预置快照文件
      const snapshotPath = path.join(USER_DATA_PATH, 'data', 'memories', 'chats', safeChatId, 'versions', 'table', `${versionLinkId}.json`);
      const snapshotData = {
        versionLinkId,
        timestamp: 1000,
        characterCardName: 'TestChar',
        sheets: ['Sheet1', 'Sheet2'],
        headers: {
          Sheet1: ['name', 'age'],
          Sheet2: ['item', 'quantity'],
        },
        data: {
          Sheet1: [{ name: 'Alice', age: 30 }, { name: 'Bob', age: 25 }],
          Sheet2: [{ item: 'Sword', quantity: 1 }],
        },
        metadata: { sheetCount: 2, totalRows: 3 },
      };
      mockFs.__setFile(snapshotPath, JSON.stringify(snapshotData));

      const result = restoreTableFromSnapshot(chatId, versionLinkId);

      // 验证返回值
      expect(result.success).toBe(true);
      expect(result.sheets).toEqual(['Sheet1', 'Sheet2']);
      expect(result.headers).toEqual({
        Sheet1: ['name', 'age'],
        Sheet2: ['item', 'quantity'],
      });
      expect(result.data).toEqual({
        Sheet1: [{ name: 'Alice', age: 30 }, { name: 'Bob', age: 25 }],
        Sheet2: [{ item: 'Sword', quantity: 1 }],
      });

      // 验证快照数据已写回 SQLite store（Task 7 表格 SQLite 化）
      expect(mockStore.save).toHaveBeenCalledTimes(1);
      const [savedChatId, savedTable] = mockStore.save.mock.calls[0];
      expect(savedChatId).toBe(chatId);
      expect(savedTable.sheets).toEqual(['Sheet1', 'Sheet2']);
      expect(savedTable.data.Sheet1).toHaveLength(2);
      expect(savedTable.data.Sheet1[0].name).toBe('Alice');
      // 应包含 sheetDescriptions 空对象（与 handler 写回结构一致）
      expect(savedTable.sheetDescriptions).toEqual({});
    });

    it('should handle single-sheet snapshot with empty data', () => {
      const chatId = 'chat-empty';
      const versionLinkId = 'v20260817_120001_empty';
      const safeChatId = 'chat-empty';

      const snapshotPath = path.join(USER_DATA_PATH, 'data', 'memories', 'chats', safeChatId, 'versions', 'table', `${versionLinkId}.json`);
      const snapshotData = {
        versionLinkId,
        timestamp: 2000,
        characterCardName: 'EmptyChar',
        sheets: ['Default'],
        headers: { Default: [] },
        data: { Default: [] },
        metadata: { sheetCount: 1, totalRows: 0 },
      };
      mockFs.__setFile(snapshotPath, JSON.stringify(snapshotData));

      const result = restoreTableFromSnapshot(chatId, versionLinkId);

      expect(result.success).toBe(true);
      expect(result.sheets).toEqual(['Default']);
      expect(result.headers).toEqual({ Default: [] });
      expect(result.data).toEqual({ Default: [] });

      // 验证写回 store 的数据
      expect(mockStore.save).toHaveBeenCalledTimes(1);
      const [, savedTable] = mockStore.save.mock.calls[0];
      expect(savedTable.sheets).toEqual(['Default']);
      expect(savedTable.data.Default).toEqual([]);
    });

    it('should handle special characters in chatId by sanitizing them for snapshot lookup', () => {
      // chatId 包含特殊字符，快照路径中的 safeChatId 应被替换为 _
      const chatId = 'chat<>:"/\\|?*';
      const versionLinkId = 'v20260817_120002_special';
      const safeChatId = 'chat_________'; // 特殊字符被替换为 _

      const snapshotPath = path.join(USER_DATA_PATH, 'data', 'memories', 'chats', safeChatId, 'versions', 'table', `${versionLinkId}.json`);
      const snapshotData = {
        versionLinkId,
        timestamp: 3000,
        characterCardName: 'SpecialChar',
        sheets: ['Sheet1'],
        headers: { Sheet1: ['key'] },
        data: { Sheet1: [{ key: 'value' }] },
        metadata: { sheetCount: 1, totalRows: 1 },
      };
      mockFs.__setFile(snapshotPath, JSON.stringify(snapshotData));

      const result = restoreTableFromSnapshot(chatId, versionLinkId);

      expect(result.success).toBe(true);
      expect(result.sheets).toEqual(['Sheet1']);
      expect(result.data).toEqual({ Sheet1: [{ key: 'value' }] });

      // 写回 store 使用原始 chatId（safeChatId 变形由 store 内部处理）
      expect(mockStore.save).toHaveBeenCalledTimes(1);
      const [savedChatId] = mockStore.save.mock.calls[0];
      expect(savedChatId).toBe(chatId);
    });
  });

  // ========== 2. 快照文件不存在 ==========
  describe('Snapshot file not found', () => {
    it('should return error when snapshot file does not exist', () => {
      const result = restoreTableFromSnapshot('chat-404', 'non_existent_version');

      expect(result.success).toBe(false);
      expect(result.error).toBe('表格快照不存在');
    });

    it('should not write to the store when snapshot is missing', () => {
      restoreTableFromSnapshot('chat-404', 'non_existent_version');
      expect(mockStore.save).not.toHaveBeenCalled();
    });
  });

  // ========== 3. 数据格式正确性 ==========
  describe('Data format correctness', () => {
    it('should handle snapshot with missing optional fields (sheets/headers/data)', () => {
      const chatId = 'chat-minimal';
      const versionLinkId = 'v20260817_120003_minimal';
      const safeChatId = 'chat-minimal';

      // 快照只有最基本的字段
      const snapshotPath = path.join(USER_DATA_PATH, 'data', 'memories', 'chats', safeChatId, 'versions', 'table', `${versionLinkId}.json`);
      mockFs.__setFile(snapshotPath, JSON.stringify({ versionLinkId, timestamp: 4000 }));

      const result = restoreTableFromSnapshot(chatId, versionLinkId);

      expect(result.success).toBe(true);
      expect(result.sheets).toEqual([]);
      expect(result.headers).toEqual({});
      expect(result.data).toEqual({});

      // 空结构也应写回 store（恢复为空表）
      expect(mockStore.save).toHaveBeenCalledTimes(1);
      const [, savedTable] = mockStore.save.mock.calls[0];
      expect(savedTable.sheets).toEqual([]);
      expect(savedTable.data).toEqual({});
    });

    it('should write back a complete table structure consistent with the handler result', () => {
      const chatId = 'chat-json-valid';
      const versionLinkId = 'v20260817_120004_valid';
      const safeChatId = 'chat-json-valid';

      const snapshotPath = path.join(USER_DATA_PATH, 'data', 'memories', 'chats', safeChatId, 'versions', 'table', `${versionLinkId}.json`);
      const snapshotData = {
        versionLinkId,
        timestamp: 5000,
        characterCardName: 'ValidChar',
        sheets: ['Stats'],
        headers: { Stats: ['hp', 'mp', 'level'] },
        data: { Stats: [{ hp: 100, mp: 50, level: 5 }] },
        metadata: { sheetCount: 1, totalRows: 1 },
      };
      mockFs.__setFile(snapshotPath, JSON.stringify(snapshotData));

      const result = restoreTableFromSnapshot(chatId, versionLinkId);

      // 验证写回 store 的结构完整（sheets/headers/data/sheetDescriptions）
      expect(mockStore.save).toHaveBeenCalledTimes(1);
      const [, savedTable] = mockStore.save.mock.calls[0];
      expect(savedTable).toHaveProperty('sheets');
      expect(savedTable).toHaveProperty('headers');
      expect(savedTable).toHaveProperty('data');
      expect(savedTable).toHaveProperty('sheetDescriptions');

      // 验证 store 数据与 handler 返回一致
      expect(savedTable.sheets).toEqual(result.sheets);
      expect(savedTable.headers).toEqual(result.headers);
      expect(savedTable.data).toEqual(result.data);
    });

    it('should reject invalid JSON in snapshot file', () => {
      const chatId = 'chat-invalid-json';
      const versionLinkId = 'v20260817_120005_bad';
      const safeChatId = 'chat-invalid-json';

      const snapshotPath = path.join(USER_DATA_PATH, 'data', 'memories', 'chats', safeChatId, 'versions', 'table', `${versionLinkId}.json`);
      // 写入非法 JSON
      mockFs.__setFile(snapshotPath, '{invalid json content');

      const result = restoreTableFromSnapshot(chatId, versionLinkId);

      expect(result.success).toBe(false);
      // JSON.parse 会抛出异常，被 catch 捕获
      expect(result.error).toBeDefined();
      // 解析失败不应写回 store
      expect(mockStore.save).not.toHaveBeenCalled();
    });
  });
});

// ============================================================================
// 手动测试步骤（SubTask 5.3）：卷回到输入框（表格回退 + 消息截断）
// 说明：此流程依赖完整的 Electron 应用与 AI 引擎，无法在单元测试环境中执行。
// ============================================================================
// 手动测试步骤 SubTask 5.3:
// 1. 启动应用，进入角色对话页面
// 2. 启用记忆表格并关联模板
// 3. 发送几条消息，确保表格数据被自动整理
// 4. 点击某条用户消息的"卷回到输入框"按钮
// 5. 验证：表格数据已回退到该消息对应版本的状态（经 memoryTableStore.save 写回 SQLite）
// 6. 验证：对话消息列表正确截断
