/**
 * 全局弹窗基座（[2026-11-21] 新增）
 *
 * 目的：修复一个普遍的交互 bug —— **在弹窗内选中文字时，如果鼠标松开的位置在弹窗范围外，
 * 弹窗会被关闭**。
 *
 * 根因：antd `Modal` 的 `maskClosable` 默认 `true`，其遮罩点击判定是「mousedown 在弹窗内、
 * mouseup 落在遮罩上」也算一次点击。用户拖选跨出弹窗边界松开鼠标，就等价于点了遮罩。
 *
 * 约定（用户明确要求）：
 *  1. **只有点击按钮才能关闭弹窗** —— 遮罩点击与 Esc 一律不关闭；
 *  2. 显式传入的 `maskClosable` / `keyboard` 仍然优先（少数场景确实需要遮罩关闭时仍可开）；
 *  3. 关闭入口统一走 `onCancel`（右上角 X 或弹窗内按钮），`onOk` 不受影响。
 *
 * 用法：把 `import { Modal } from 'antd'` 换成
 *       `import { AppModal as Modal } from '<相对路径>/Common/AppModal'`，
 * 其余调用写法（`<Modal ...>`、`Modal.confirm`）保持不变。
 *
 * 静态方法 `confirm` / `info` / `warning` / `error` / `success` 同样默认
 * `maskClosable: false` + `keyboard: false`，保证「只有按钮能关」在全站一致。
 */
import React from 'react';
import { Modal as AntModal } from 'antd';
import type { ModalProps } from 'antd';

/** 类型 re-export：调用方以 `import { AppModal as Modal } from .../AppModal` 替换后，`ModalProps` 仍可从此处取 */
export type { ModalProps } from 'antd';

/** 受控弹窗：默认禁用遮罩关闭与 Esc 关闭，显式传参优先 */
export const AppModal: React.FC<ModalProps> & {
  confirm: typeof AntModal.confirm;
  info: typeof AntModal.info;
  success: typeof AntModal.success;
  error: typeof AntModal.error;
  warning: typeof AntModal.warning;
} = (props) => (
  <AntModal
    maskClosable={false}
    keyboard={false}
    {...props}
  />
) as any;

AppModal.displayName = 'AppModal';

/** 静态方法的统一默认项（不关闭、不响应 Esc） */
const STATIC_MODAL_DEFAULTS = { maskClosable: false, keyboard: false } as const;

AppModal.confirm = ((config: Parameters<typeof AntModal.confirm>[0]) =>
  AntModal.confirm({ ...STATIC_MODAL_DEFAULTS, ...config })) as typeof AntModal.confirm;
AppModal.info = ((config: Parameters<typeof AntModal.info>[0]) =>
  AntModal.info({ ...STATIC_MODAL_DEFAULTS, ...config })) as typeof AntModal.info;
AppModal.success = ((config: Parameters<typeof AntModal.success>[0]) =>
  AntModal.success({ ...STATIC_MODAL_DEFAULTS, ...config })) as typeof AntModal.success;
AppModal.error = ((config: Parameters<typeof AntModal.error>[0]) =>
  AntModal.error({ ...STATIC_MODAL_DEFAULTS, ...config })) as typeof AntModal.error;
AppModal.warning = ((config: Parameters<typeof AntModal.warning>[0]) =>
  AntModal.warning({ ...STATIC_MODAL_DEFAULTS, ...config })) as typeof AntModal.warning;

export default AppModal;
