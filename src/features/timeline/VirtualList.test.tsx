import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import VirtualList from "./VirtualList";

describe("VirtualList", () => {
  it("只渲染视口窗口内的行，而非全部", () => {
    const items = Array.from({ length: 200 }, (_, i) => i);
    const { container } = render(
      <VirtualList items={items} itemHeight={150} renderItem={(n) => <div>row-{n}</div>} />,
    );
    const rendered = container.querySelectorAll("[style*='height: 150px']");
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.length).toBeLessThan(200);
  });

  it("空列表不渲染行", () => {
    const { container } = render(
      <VirtualList items={[]} itemHeight={150} renderItem={() => <div>x</div>} />,
    );
    expect(container.querySelectorAll("[style*='height: 150px']")).toHaveLength(0);
  });
});
