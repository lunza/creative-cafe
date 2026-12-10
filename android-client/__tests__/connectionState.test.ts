/**
 * 连接状态迁移单测（Spec: redesign-mobile-minimal-chat-client / Task 6.2）
 *
 * 只测 store 的状态机语义：发现中 → 已连接 / 已断开 / 失败，
 * 以及 setConnected / disconnect 对 connectionState 与 discoveryProgress 的副作用。
 * AsyncStorage 由 jest.setup.js 统一 mock，不触碰真实存储。
 */

import { useAppStore } from '../src/store';

describe('连接状态迁移', () => {
  beforeEach(() => {
    // 回到干净初态（store 是模块级单例）
    useAppStore.setState({
      baseUrl: null,
      screen: 'connect',
      activeCharacter: null,
      connectionState: 'idle',
      discoveryProgress: null,
    });
  });

  it('初态为 idle，无发现进度', () => {
    const s = useAppStore.getState();
    expect(s.connectionState).toBe('idle');
    expect(s.discoveryProgress).toBeNull();
    expect(s.screen).toBe('connect');
  });

  it('发现中 → 已连接：setConnected 写地址、进列表、清进度', async () => {
    useAppStore.getState().setConnectionState('discovering');
    useAppStore.getState().setDiscoveryProgress({ done: 120, total: 2540 });
    expect(useAppStore.getState().connectionState).toBe('discovering');
    expect(useAppStore.getState().discoveryProgress).toEqual({ done: 120, total: 2540 });

    await useAppStore.getState().setConnected('192.168.1.100:8787');

    const s = useAppStore.getState();
    expect(s.baseUrl).toBe('192.168.1.100:8787');
    expect(s.screen).toBe('list');
    expect(s.connectionState).toBe('connected');
    expect(s.discoveryProgress).toBeNull();
  });

  it('发现中 → 失败：连接页停留并展示失败态', () => {
    useAppStore.getState().setConnectionState('discovering');
    useAppStore.getState().setConnectionState('failed');
    expect(useAppStore.getState().connectionState).toBe('failed');
    expect(useAppStore.getState().screen).toBe('connect');
    expect(useAppStore.getState().baseUrl).toBeNull();
  });

  it('已连接 → 主动断开：清地址与角色、回连接页、标记 disconnected', () => {
    useAppStore.setState({
      baseUrl: '192.168.1.100:8787',
      screen: 'chat',
      activeCharacter: { id: 'a.png' } as never,
      connectionState: 'connected',
      discoveryProgress: { done: 10, total: 20 },
    });

    useAppStore.getState().disconnect();

    const s = useAppStore.getState();
    expect(s.baseUrl).toBeNull();
    expect(s.screen).toBe('connect');
    expect(s.activeCharacter).toBeNull();
    expect(s.connectionState).toBe('disconnected');
    expect(s.discoveryProgress).toBeNull();
  });

  it('发现进度可单独清空（离开发现页时）', () => {
    useAppStore.getState().setDiscoveryProgress({ done: 5, total: 100 });
    useAppStore.getState().setDiscoveryProgress(null);
    expect(useAppStore.getState().discoveryProgress).toBeNull();
  });
});
