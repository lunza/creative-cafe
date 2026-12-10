import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useUIStore } from '../../stores/uiStore';
import { perfRoutePhase } from '../../utils/perfTrace';

interface PageTransitionProps {
  children: React.ReactNode;
  activeKey: string;
}

const PageTransition: React.FC<PageTransitionProps> = ({ children, activeKey }) => {
  const animationEnabled = useUIStore(s => s.animationEnabled);
  const [displayChildren, setDisplayChildren] = useState(children);
  const [displayKey, setDisplayKey] = useState(activeKey);
  const [animClass, setAnimClass] = useState('');
  const [isFirstRender, setIsFirstRender] = useState(true);

  const pendingChildrenRef = useRef(children);
  const pendingKeyRef = useRef(activeKey);

  useEffect(() => {
    pendingChildrenRef.current = children;
    pendingKeyRef.current = activeKey;
  });

  // [2026-11-10] 切页「立即挂载」改造（性能）
  // 原实现：点击 → 播 300ms 退场动画 → 定时器到点才 setDisplayChildren 挂载新页面。
  // 实测打包版（默认开启动画）每次切页 route:swap 恒为 305~310ms，即每次切换都硬等一个动画，
  // 页面本体的加载与渲染被推迟 300ms 之后才开始。
  // 现改为：点击即换页，动画只做「入场」视觉过渡（原入场动画保留），阻塞消失。
  // 交互语义不变：用户点哪个菜单就渲染哪个页面，只是不再为动画买单。
  useEffect(() => {
    if (isFirstRender) {
      setIsFirstRender(false);
      return;
    }
    if (activeKey === displayKey) return;

    perfRoutePhase('swap', pendingKeyRef.current);
    setDisplayKey(pendingKeyRef.current);
    setDisplayChildren(pendingChildrenRef.current);
    setAnimClass(animationEnabled ? 'page-enter' : '');
  }, [activeKey, displayKey, animationEnabled, isFirstRender]);

  const handleAnimationEnd = useCallback((e: React.AnimationEvent<HTMLDivElement>) => {
    if (e.animationName === 'pageEnter') {
      setAnimClass('');
    }
  }, []);

  return (
    <div
      key={displayKey}
      className={`page-transition-wrapper ${animClass}`}
      onAnimationEnd={handleAnimationEnd}
    >
      {displayChildren}
    </div>
  );
};

export default PageTransition;
