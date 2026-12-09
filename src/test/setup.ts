import "@testing-library/jest-dom/vitest";

// jsdom 未实现 matchMedia；App 的“跟随系统”主题需要它。
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

// jsdom 未实现 elementFromPoint；ProseMirror 的拖拽处理会用到。
if (!document.elementFromPoint) {
  document.elementFromPoint = () => null;
}
