import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import DayDots from "./DayDots";

describe("DayDots", () => {
  it("最多渲染 3 个色点", () => {
    const dots = [
      { key: "a", color: "#111" },
      { key: "b", color: "#222" },
      { key: "c", color: "#333" },
      { key: "d", color: "#444" },
    ];
    const { container } = render(<DayDots dots={dots} extra={1} />);
    expect(container.querySelectorAll(".sj-daydot")).toHaveLength(3);
  });

  it("超出以 +N 显示", () => {
    const { container } = render(<DayDots dots={[{ key: "a", color: "#1" }]} extra={2} />);
    expect(container.querySelector(".sj-daydot-more")?.textContent).toBe("+2");
  });

  it("无额外不显示 +N", () => {
    const { container } = render(<DayDots dots={[{ key: "a", color: "#1" }]} extra={0} />);
    expect(container.querySelector(".sj-daydot-more")).toBeNull();
  });

  it("含媒体显示标记", () => {
    const { container } = render(<DayDots dots={[]} extra={0} hasMedia />);
    expect(container.querySelector(".sj-daymedia")).not.toBeNull();
  });
});
