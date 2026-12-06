"""Dataset statistics for the /stats page.

There is deliberately no "fewest listed effects" ranking: drugs at the low
end are mostly ones with little or no US label coverage in OnSIDES, and a
bottom list would read as "safest drugs". The low end is shown only as part
of the distribution.
"""

import math

HISTOGRAM_EDGES = [(1, 5), (6, 10), (11, 25), (26, 50), (51, 100), (101, 200), (201, None)]


def top_drugs(counts: dict[str, int], labels: dict[str, str], n: int = 20) -> list[dict]:
    """The n drugs with the most distinct listed effects, ties broken by label."""
    ranked = sorted(counts.items(), key=lambda item: (-item[1], labels[item[0]].casefold()))
    return [
        {"id": f"drug:{ingredient_id}", "label": labels[ingredient_id], "effects": count}
        for ingredient_id, count in ranked[:n]
    ]


def nearest_rank(sorted_values: list[int], fraction: float) -> int:
    """The smallest value with at least `fraction` of values at or below it."""
    return sorted_values[max(1, math.ceil(len(sorted_values) * fraction)) - 1]


def distribution(counts: dict[str, int]) -> dict:
    """Quartiles and histogram of listed effects per drug, over drugs with at least one."""
    values = sorted(count for count in counts.values() if count > 0)
    buckets = [
        {"min": low, "max": high, "count": sum(1 for v in values if v >= low and (high is None or v <= high))}
        for low, high in HISTOGRAM_EDGES
    ]
    return {
        "p25": nearest_rank(values, 0.25),
        "median": nearest_rank(values, 0.5),
        "p75": nearest_rank(values, 0.75),
        "max": values[-1],
        "buckets": buckets,
    }
