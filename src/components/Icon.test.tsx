import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import Icon from "./Icon";
import { hasIcon, iconNames } from "./icons";

describe("Icon", () => {
  it("暴露交付包内联图标名（含 pen-line/search/moon/sun）", () => {
    const names = iconNames();
    expect(names).toContain("pen-line");
    expect(names).toContain("search");
    expect(names).toContain("moon");
    expect(names).toContain("sun");
    expect(names.length).toBeGreaterThanOrEqual(30);
  });

  it("hasIcon 区分存在与缺失", () => {
    expect(hasIcon("settings")).toBe(true);
    expect(hasIcon("no-such-icon")).toBe(false);
  });

  it("存在的图标内联 svg 并继承 currentColor", () => {
    const { container } = render(<Icon name="search" size={20} label="搜索" />);
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("stroke")).toBe("currentColor");
  });

  it("有 label 时暴露可访问名称，无 label 时装饰性隐藏", () => {
    const labeled = render(<Icon name="search" label="搜索" />);
    const wrap = labeled.container.querySelector('[role="img"]');
    expect(wrap?.getAttribute("aria-label")).toBe("搜索");

    const decorative = render(<Icon name="search" />);
    expect(decorative.container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it("缺失图标不伪造，渲染占位", () => {
    const { container } = render(<Icon name="no-such-icon" />);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.firstChild).not.toBeNull();
  });
});
