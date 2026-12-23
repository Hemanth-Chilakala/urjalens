import type { UncountedDay } from "../api/types";
import { num, uiText } from "../lib/format";
/** Days left out of the saving, as jobs someone can do. Renders nothing when there are none. */
export function UncountedDays({
  days,
  limit = 3,
}: {
  days?: UncountedDay[];
  limit?: number;
}) {
  if (!days?.length) return null;
  // Days a weight can rescue come first: they are the ones worth asking for.
  const sorted = [...days].sort(
    (a, b) => Number(b.can_count_with_weights) - Number(a.can_count_with_weights),
  );
  const rest = days.length - limit;
  return (
    <section className="uncounted" aria-label="Days that do not count yet">
      <h3>
        {days.length === 1
          ? "1 day does not count yet"
          : `${num(days.length)} days do not count yet`}
      </h3>
      <ul>
        {sorted.slice(0, limit).map((d) => (
          <li key={d.date}>
            {d.can_count_with_weights
              ? `${num(d.missing_weight_count)} ${d.missing_weight_count === 1 ? "heat" : "heats"} on ${d.short_date} ${d.missing_weight_count === 1 ? "has no weight. Its real weight" : "have no weight. Their real weights"} would let the day count.`
              : uiText(d.prompt)}
          </li>
        ))}
        {rest > 0 && <li>And {num(rest)} more.</li>}
      </ul>
    </section>
  );
}
