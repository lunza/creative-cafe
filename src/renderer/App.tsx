import { Suspense, useEffect, useLayoutEffect, type ReactNode } from 'react';
import { Layout, Spin } from 'antd';
import { useUIStore } from './stores/uiStore';
import { useSettingStore } from './stores/settingStore';
import Sidebar from './components/Layout/Sidebar';
import Header from './components/Layout/Header';
import { ThemeProvider } from './components/Common/ThemeProvider';
import PageTransition from './components/Layout/PageTransition';
import { perfBoot, perfRoutePhase } from './utils/perfTrace';
import Dashboard from './components/Dashboard/Dashboard';
import { findRouteComponent, routePreloaders } from './routeConfig';
import { startRoutePrefetch } from './utils/routePrefetch';
import { useDataStore } from './stores/dataStore';
import { useWorldBookStore } from './stores/worldBookStore';
import './styles/ui-variables.css';
import './styles/App.css';
import './styles/animations.css';
import './styles/compact.css';

// 路由懒加载时的占位 fallback（居中 Spin）
const routeFallback = (
  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
    <Spin size="large" />
  </div>
);

/**
 * [2026-11-10] 页面切换探针：挂在 Suspense 内部，懒加载 chunk 就绪前不会挂载，
 * 因此它的 layout effect 触发时刻 =「新页面组件已可渲染」；再用双 rAF 取首帧上屏时刻。
 * 生产构建下 perfRoutePhase 为空操作，零开销。
 */
function RouteProbe({ tab, children }: { tab: string; children: ReactNode }) {
  useLayoutEffect(() => {
    perfRoutePhase('mount', tab);
    requestAnimationFrame(() => requestAnimationFrame(() => perfRoutePhase('paint', tab)));
  }, [tab]);
  return <>{children}</>;
}

const { Content } = Layout;

function App() {
  const activeTab = useUIStore(s => s.activeTab);
  const compactMode = useUIStore(s => s.compactMode);
  const animationEnabled = useUIStore(s => s.animationEnabled);
  const settingReady = useSettingStore(s => s.setting !== null);

  useEffect(() => {
    // 应用启动时全局加载设置：settingStore 无初始值，此前依赖各页面组件自行 fetchSetting
    // （Dashboard/Settings 等的挂载 effect）。uiStore.activeTab 会恢复上次所在页，
    // 若恢复到的页面不触发 fetch（如创作中心），读取设置的功能（如漫画解析的
    // supportsVision 判断）会拿到 null 而误报「AI 模型不支持图片识别」。
    perfBoot('app-mounted');
    useSettingStore.getState().fetchSetting();
  }, []);

  // [2026-11-10] 列表缓存定时刷新：每 1 小时对「已经加载过的」列表做一次静默回源。
  // 只刷新有缓存的数据（没进过的页面不产生任何 IPC），窗口不可见时跳过，避免空转。
  // 周期按用户要求定为 1h；读路径本身还有 SWR 后台回源（节流 5s）兜底，1h 只是「保活」。
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void useDataStore.getState().revalidateCharacters();
      void useDataStore.getState().revalidateAvatars();
      void useWorldBookStore.getState().revalidateWorldBooks();
    }, 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  // [2026-11-10] 「设置就绪」是首屏真正可用的关键节点（各页面都在等它）
  useEffect(() => {
    if (!settingReady) return;
    perfBoot('setting-ready');
    // [2026-11-10] 首屏就绪后在空闲期预取其余路由 chunk：
    // 把「首次进入某页要下载/解析 chunk」的成本挪到用户还没点菜单的时候。
    startRoutePrefetch(routePreloaders);
  }, [settingReady]);

  useEffect(() => {
    if (compactMode) {
      document.body.classList.add('compact-mode');
    } else {
      document.body.classList.remove('compact-mode');
    }
  }, [compactMode]);

  useEffect(() => {
    if (!animationEnabled) {
      document.getElementById('root')?.classList.add('animation-disabled');
    } else {
      document.getElementById('root')?.classList.remove('animation-disabled');
    }
  }, [animationEnabled]);

  const renderContent = () => {
    const Component = findRouteComponent(activeTab);
    if (Component) {
      return <Component />;
    }
    // 兼容原 default 行为：未配置 component 的 tab（如存量 localStorage 残留键）回退到 Dashboard
    return <Dashboard />;
  };

  return (
    <ThemeProvider>
      <Layout className="app-layout">
        <Sidebar />
        <Layout>
          <Header />
          <Content className="app-content">
            <PageTransition activeKey={activeTab}>
              {/* Suspense 仅包裹路由内容，保持 Sidebar/Header 始终可见 */}
              <Suspense fallback={routeFallback}>
                <RouteProbe tab={activeTab}>{renderContent()}</RouteProbe>
              </Suspense>
            </PageTransition>
          </Content>
        </Layout>
      </Layout>
    </ThemeProvider>
  );
}

export default App;
