/**
 * 移动端返回处理栈：弹层/子视图在打开时压入一个 handler，返回时从栈顶向下找第一个
 * 能消费返回事件的 handler（返回 true 表示已处理、阻止退出）。用于让系统返回键先关闭
 * 当前弹层，而不是直接退出应用。
 */
type Handler = () => boolean;

const stack: Handler[] = [];

export function pushBackHandler(h: Handler): () => void {
  stack.push(h);
  return () => {
    const i = stack.indexOf(h);
    if (i >= 0) stack.splice(i, 1);
  };
}

export function dispatchBack(): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i]!()) return true;
  }
  return false;
}
