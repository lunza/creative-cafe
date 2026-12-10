/**
 * [2026-10-22] Jest 全局原生模块桩：
 * App.test.tsx 会渲染整个 App，链路里包含 AsyncStorage / Clipboard / SafeArea 等原生模块，
 * 在 node 环境没有原生二进制，必须在此统一 mock，否则测试套件在 import 阶段就崩溃。
 */

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(key => Promise.resolve(store.has(key) ? store.get(key) : null)),
      setItem: jest.fn((key, value) => {
        store.set(key, value);
        return Promise.resolve();
      }),
      removeItem: jest.fn(key => {
        store.delete(key);
        return Promise.resolve();
      }),
      clear: jest.fn(() => {
        store.clear();
        return Promise.resolve();
      }),
      getAllKeys: jest.fn(() => Promise.resolve([...store.keys()])),
      multiGet: jest.fn(keys => Promise.resolve(keys.map(k => [k, store.get(k) ?? null]))),
      multiSet: jest.fn(pairs => {
        pairs.forEach(([k, v]) => store.set(k, v));
        return Promise.resolve();
      }),
      multiRemove: jest.fn(keys => {
        keys.forEach(k => store.delete(k));
        return Promise.resolve();
      }),
    },
  };
});

jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: {
    setString: jest.fn(),
    getString: jest.fn(() => Promise.resolve('')),
  },
}));

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const inset = { top: 0, right: 0, bottom: 0, left: 0 };
  const frame = { x: 0, y: 0, width: 390, height: 844 };
  return {
    SafeAreaProvider: ({ children }) => React.createElement(React.Fragment, null, children),
    SafeAreaView: ({ children }) => React.createElement(React.Fragment, null, children),
    SafeAreaInsetsContext: React.createContext(inset),
    SafeAreaFrameContext: React.createContext(frame),
    useSafeAreaInsets: () => inset,
    useSafeAreaFrame: () => frame,
    initialWindowMetrics: { insets: inset, frame },
  };
});
