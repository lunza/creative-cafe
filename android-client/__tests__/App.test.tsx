/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';

/**
 * [2026-12-08] 连接页改为挂载即自动发现，这里把发现模块替换为空结果，
 * 避免单测发起真实网络探测（也保证测试进程能正常退出）。
 */
jest.mock('../src/api/discovery', () => ({
  discoverServer: jest.fn().mockResolvedValue({
    addresses: [],
    fromCache: false,
    cancelled: false,
    scanned: 0,
  }),
}));

test('renders connect screen initially', async () => {
  let tree: ReactTestRenderer.ReactTestRenderer | null = null;
  await ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<App />);
  });
  // 卸载以触发 useEffect 清理，杜绝异步回调在环境销毁后落地
  await ReactTestRenderer.act(() => {
    tree?.unmount();
  });
});
