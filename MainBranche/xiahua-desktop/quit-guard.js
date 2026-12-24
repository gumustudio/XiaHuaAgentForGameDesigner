'use strict';

// 所有主动退出共用同一确认流程。无法读取状态时默认保留工作现场。
async function canQuit(readState, prompt) {
  let timer;
  let state;
  try {
    state = await Promise.race([
      readState(),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 3500); }),
    ]);
  } catch {
    state = null;
  } finally {
    clearTimeout(timer);
  }
  if (state?.saving) {
    await prompt({ type: 'info', message: '正在保存，请稍后再退出。', buttons: ['返回'], cancelId: 0 });
    return false;
  }
  if (Array.isArray(state?.pending) && !state.pending.length) return true;
  const result = await prompt({
    type: 'warning',
    message: state?.pending?.length ? state.pending.join('、') + ' 有未保存的修改。' : '无法确认编辑器的保存状态。',
    detail: '退出将丢失未保存内容。',
    buttons: ['返回编辑', '放弃并退出'], defaultId: 0, cancelId: 0,
  });
  return result.response === 1;
}

module.exports = { canQuit };
