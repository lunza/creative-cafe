/**
 * [2026-10-22] 修正 @react-native-async-storage 的 ESM 转换：
 * RN 预设默认只放行 react-native / @react-native(-community)，
 * 而 store.ts 直接 import AsyncStorage，导致 App.test.tsx 无法运行。
 * 仅扩展放行名单，不改变其余默认行为。
 */
module.exports = {
  preset: '@react-native/jest-preset',
  setupFiles: ['<rootDir>/jest.setup.js'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-native-async-storage|react-native-sse|react-native-paper|react-native-vector-icons|react-native-safe-area-context|react-native-image-picker)/)',
  ],
};
