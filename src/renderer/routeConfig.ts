/**
 * 统一路由配置 - 单一数据源 (Single Source of Truth)
 *
 * Sidebar 菜单与 App.tsx 的渲染块均从此处消费配置，
 * 新增 tab 只需在此处添加一项即可。
 *
 * L-6/S-7 测试菜单收敛（debugMode 门控保留，devOnly 测试页逐一评估）：
 *  - TestPage（MarkdownEditor 组件演示页，无诊断价值）已删除，test-markdown 子项随之移除。
 *  - test-vector 子项原无 component（点击落 default 渲染 Dashboard，体验陷阱）已删除。
 *  - DocumentVectorPage 是向量化管线真实诊断工具（上传/分块/检索/统计，
 *    documentVectorService 同时被 KnowledgeBaseService 消费）保留，「测试」菜单项
 *    直接指向它并在 label 标注「测试」。
 */
import React from 'react';
import {
  DashboardOutlined,
  SettingOutlined,
  BookOutlined,
  UserOutlined,
  ToolOutlined,
  ThunderboltOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  MessageOutlined,
  RobotOutlined,
  StarOutlined,
  SafetyCertificateOutlined
} from '@ant-design/icons';

// ---------------------------------------------------------------------------
// [2026-11-10] 路由级代码分割：把每个 import() 抽成命名 loader，
// 使「懒加载」与「空闲预取」共用同一份 loader 定义（见 utils/routePrefetch.ts），
// 避免两处各写一遍 import 路径导致漂移。
// ---------------------------------------------------------------------------
const loadDashboard = () => import('./components/Dashboard/Dashboard');
const loadWorldBookManager = () => import('./components/WorldBook/WorldBookManager');
const loadAvatarManager = () => import('./components/Avatar/AvatarManager');
const loadCharacterManager = () => import('./components/Character/CharacterManager');
const loadSettings = () => import('./components/Settings/Settings');
const loadMemoryChatManager = () => import('./components/MemoryChat/MemoryChatManager');
const loadDocumentVectorPage = () => import('./components/Test/DocumentVectorPage');
// 命名导出需要通过 .then(m => ({ default: m.X })) 适配 React.lazy 的 default 导入约定
const loadKnowledgeBaseManager = () =>
  import('./components/KnowledgeBase/KnowledgeBaseManager').then(m => ({ default: m.KnowledgeBaseManager }));
const loadCreationCenter = () =>
  import('./components/Chat/CreationCenter').then(m => ({ default: m.CreationCenter }));
const loadPromptManagement = () => import('./components/PromptManagement/PromptManagement');
const loadAgentCenter = () => import('./components/AgentCenter/AgentCenter');
const loadStyleCenter = () => import('./components/StyleCenter/StyleCenter');
const loadQualityCenter = () => import('./components/QualityCenter/QualityCenter');

const Dashboard = React.lazy(loadDashboard);
const WorldBookManager = React.lazy(loadWorldBookManager);
const AvatarManager = React.lazy(loadAvatarManager);
const CharacterManager = React.lazy(loadCharacterManager);
const Settings = React.lazy(loadSettings);
const MemoryChatManager = React.lazy(loadMemoryChatManager);
const DocumentVectorPage = React.lazy(loadDocumentVectorPage);
const KnowledgeBaseManager = React.lazy(loadKnowledgeBaseManager);
const CreationCenter = React.lazy(loadCreationCenter);
const PromptManagement = React.lazy(loadPromptManagement);
const AgentCenter = React.lazy(loadAgentCenter);
const StyleCenter = React.lazy(loadStyleCenter);
const QualityCenter = React.lazy(loadQualityCenter);

/**
 * 空闲预取顺序（按实际使用频次排序）：首屏（dashboard）已加载，故不列入。
 * 预取只下载/解析 chunk，不挂载组件，不改变任何页面行为。
 */
export const routePreloaders: Array<() => Promise<unknown>> = [
  loadCreationCenter,
  loadCharacterManager,
  loadWorldBookManager,
  loadSettings,
  loadAvatarManager,
  loadMemoryChatManager,
  loadKnowledgeBaseManager,
  loadPromptManagement,
  loadAgentCenter,
  loadStyleCenter,
  loadQualityCenter,
  loadDocumentVectorPage
];

export interface RouteConfig {
  /** 唯一 key，与 uiStore.activeTab 对应 */
  key: string;
  /** 菜单显示文本（不含 DEV 徽标） */
  label: string;
  /** antd 图标组件类型，由 Sidebar 渲染为 <Icon /> */
  icon: React.ComponentType<any>;
  /** 渲染组件；省略时 App.tsx 走默认 fallback（Dashboard） */
  component?: React.ComponentType<any>;
  /** 是否仅在 debugMode 下显示；DEV 徽标由 Sidebar 渲染 */
  devOnly?: boolean;
  /** 隐藏菜单项（不显示在侧边栏，但路由仍可用） */
  hidden?: boolean;
  /** 固定在菜单列表最下方（如设置） */
  pinnedBottom?: boolean;
  /** 子菜单（如测试集） */
  children?: RouteConfig[];
}

export const routeConfigs: RouteConfig[] = [
  {
    key: 'dashboard',
    label: '仪表盘',
    icon: DashboardOutlined,
    component: Dashboard
  },
  {
    key: 'chat',
    label: '创作中心',
    icon: MessageOutlined,
    component: CreationCenter
  },
  {
    key: 'worldbook',
    label: '世界书',
    icon: BookOutlined,
    component: WorldBookManager
  },
  {
    key: 'avatar',
    label: '用户人设',
    icon: ThunderboltOutlined,
    component: AvatarManager
  },
  {
    key: 'character',
    label: '角色卡',
    icon: UserOutlined,
    component: CharacterManager
  },
  {
    key: 'memory',
    label: '记忆中心',
    icon: DatabaseOutlined,
    component: MemoryChatManager
  },
  {
    key: 'style-center',
    label: '风格中心',
    icon: StarOutlined,
    component: StyleCenter
  },
  {
    key: 'quality-center',
    label: '质检中心',
    icon: SafetyCertificateOutlined,
    component: QualityCenter
  },
  {
    key: 'knowledge',
    label: '知识库',
    icon: FileTextOutlined,
    component: KnowledgeBaseManager
  },
  {
    key: 'agent-center',
    label: '智能体中心',
    icon: RobotOutlined,
    component: AgentCenter
  },
  {
    key: 'prompt-management',
    label: '提示词管理',
    icon: FileTextOutlined,
    component: PromptManagement
  },
  {
    // L-6/S-7：收敛为单一诊断入口（向量化管线诊断工具），label 标注「测试」
    key: 'test',
    label: '测试 · 向量化诊断',
    icon: ToolOutlined,
    component: DocumentVectorPage,
    devOnly: true
  },
  {
    key: 'settings',
    label: '设置',
    icon: SettingOutlined,
    component: Settings,
    pinnedBottom: true
  }
];

/**
 * 根据 activeTab 查找对应的渲染组件。
 * 不存在或未配置 component 时返回 null（由调用方走 default fallback）。
 */
export function findRouteComponent(activeTab: string): React.ComponentType<any> | null {
  for (const route of routeConfigs) {
    if (route.key === activeTab) {
      return route.component ?? null;
    }
    if (route.children) {
      for (const child of route.children) {
        if (child.key === activeTab) {
          return child.component ?? null;
        }
      }
    }
  }
  return null;
}

/**
 * 根据 debugMode 过滤生成菜单项配置。
 * 包含 DEV 徽标的 JSX 由 Sidebar 端基于 devOnly 渲染，
 * 此处仅返回数据，避免在数据层耦合视图。
 */
export function getMenuRoutes(debugMode: boolean): RouteConfig[] {
  return routeConfigs.filter((route) => (!route.devOnly || debugMode) && !route.hidden);
}
