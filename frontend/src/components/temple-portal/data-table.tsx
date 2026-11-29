import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Column<Row> {
  key: string;
  header: ReactNode;
  cell: (row: Row) => ReactNode;
  /** Right-align numbers. */
  numeric?: boolean;
}

/**
 * A plain accessible table (caption, scoped headers). It scrolls sideways INSIDE its own
 * wrapper on a phone; the page never gets a horizontal scrollbar.
 */
export function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  className,
}: {
  caption: string;
  columns: Column<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  className?: string;
}) {
  return (
    <div
      className={cn("overflow-x-auto rounded-md border border-ctx-line", className)}
      // A scrollable region must be reachable by keyboard.
      tabIndex={0}
      role="region"
      aria-label={caption}
    >
      <table className="w-full min-w-max border-collapse type-body-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-ctx-line bg-cream text-left">
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cn(
                  "px-3 py-3 font-semibold text-ctx-heading",
                  c.numeric && "text-right",
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className="border-b border-ctx-line last:border-0">
              {columns.map((c, i) =>
                i === 0 ? (
                  <th
                    key={c.key}
                    scope="row"
                    className="px-3 py-3 text-left font-medium text-ctx-heading"
                  >
                    {c.cell(row)}
                  </th>
                ) : (
                  <td
                    key={c.key}
                    className={cn("px-3 py-3 text-ctx-body", c.numeric && "text-right")}
                  >
                    {c.cell(row)}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
