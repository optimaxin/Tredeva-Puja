import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { BarList } from "./bar-list";
import { ChartFrame } from "./chart-frame";
import { TimeSeriesChart, bucketLabel } from "./time-series-chart";

const points = [
  { bucket: "2026-11-01", value: 100_000 },
  { bucket: "2026-11-02", value: 250_000 },
  { bucket: "2026-11-03", value: 0 },
];

describe("TimeSeriesChart", () => {
  it("is a keyboard-reachable group named for the series, with the drawing hidden from assistive tech", () => {
    renderWithIntl(
      <TimeSeriesChart points={points} bucket="day" money seriesLabel="Chadawa amount" />,
    );
    const group = screen.getByTestId("time-series");
    expect(group).toHaveAttribute("tabindex", "0");
    expect(group).toHaveAccessibleName(/Chadawa amount over time/);
    expect(group.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(group.querySelectorAll("path").length).toBe(2); // area wash + 2px line
    const line = group.querySelectorAll("path")[1]!;
    expect(line).toHaveAttribute("stroke-width", "2");
  });

  it("arrow keys read each point aloud in a live region and show the tooltip", async () => {
    renderWithIntl(
      <TimeSeriesChart points={points} bucket="day" money seriesLabel="Chadawa amount" />,
    );
    const group = screen.getByTestId("time-series");
    group.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(group.querySelector("[aria-live]")).toHaveTextContent("1 Nov: ₹1,000");
    await userEvent.keyboard("{ArrowRight}");
    expect(group.querySelector("[aria-live]")).toHaveTextContent("2 Nov: ₹2,500");
    expect(screen.getByTestId("chart-tooltip")).toHaveTextContent("₹2,500");
    await userEvent.keyboard("{End}");
    expect(group.querySelector("[aria-live]")).toHaveTextContent("3 Nov: ₹0");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("chart-tooltip")).not.toBeInTheDocument();
  });

  it("counts are plain numbers, not rupees, and an empty series still draws an axis", () => {
    const { unmount } = renderWithIntl(
      <TimeSeriesChart
        points={points.map((p) => ({ ...p, value: p.value / 100_000 }))}
        bucket="day"
        money={false}
        seriesLabel="Offerings"
      />,
    );
    const texts = [...screen.getByTestId("time-series").querySelectorAll("text")].map(
      (t) => t.textContent,
    );
    expect(texts.some((t) => t?.includes("₹"))).toBe(false);
    unmount();
    renderWithIntl(<TimeSeriesChart points={[]} bucket="day" money seriesLabel="X" />);
    expect(
      screen.getByTestId("time-series").querySelectorAll("line").length,
    ).toBeGreaterThan(0);
  });

  it("pointer movement moves the crosshair", () => {
    renderWithIntl(
      <TimeSeriesChart points={points} bucket="day" money seriesLabel="Chadawa amount" />,
    );
    const rect = screen.getByTestId("time-series").querySelector("rect")!;
    fireEvent.pointerMove(rect, { clientX: 0 });
    expect(screen.getByTestId("chart-tooltip")).toHaveTextContent("1 Nov");
    fireEvent.pointerLeave(rect);
    expect(screen.queryByTestId("chart-tooltip")).not.toBeInTheDocument();
  });
});

describe("bucketLabel", () => {
  const weekOf = (d: string) => `Week of ${d}`;
  it("day, week and month", () => {
    expect(bucketLabel("day", "2026-11-12", "en", weekOf)).toBe("12 Nov");
    expect(bucketLabel("week", "2026-11-10", "en", weekOf)).toBe("Week of 10 Nov");
    expect(bucketLabel("month", "2026-11-01", "en", weekOf)).toBe("Nov 2026");
  });
});

describe("BarList", () => {
  const items = [
    {
      id: "a",
      label: "Flowers",
      value: 300,
      valueText: "₹3",
      detail: <p>6 offerings</p>,
    },
    { id: "b", label: "Lamp", value: 100, valueText: "₹1", muted: true },
  ];
  it("shows each value at the tip of a thin bar proportional to the largest", () => {
    renderWithIntl(<BarList items={items} ariaLabel="By offering" />);
    expect(screen.getByRole("list", { name: "By offering" })).toBeInTheDocument();
    expect(screen.getByText("₹3")).toBeInTheDocument();
    const bars = [
      ...document.querySelectorAll<HTMLElement>(
        "[data-testid=bar-list] li span[aria-hidden] > span",
      ),
    ];
    expect(bars.map((b) => parseFloat(b.style.width))).toEqual([
      100,
      expect.closeTo(33.33, 1),
    ]);
    for (const b of bars) expect(parseInt(b.style.height, 10)).toBeLessThanOrEqual(24);
  });
  it("shows the details on focus and hides them again on blur", async () => {
    renderWithIntl(<BarList items={items} ariaLabel="By offering" />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    await userEvent.tab();
    expect(screen.getByRole("tooltip")).toHaveTextContent("6 offerings");
    await userEvent.tab();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});

describe("ChartFrame", () => {
  it("switches between the chart and its table", async () => {
    renderWithIntl(
      <ChartFrame
        title="T"
        summary="S"
        chart={<p>the chart</p>}
        table={<p>the table</p>}
      />,
    );
    expect(screen.getByRole("group", { name: "T" })).toHaveAccessibleDescription("S");
    expect(screen.getByText("the chart")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Chart" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByText("the table")).toBeInTheDocument();
    expect(screen.queryByText("the chart")).not.toBeInTheDocument();
  });
});
