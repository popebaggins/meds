#!/usr/bin/env python3
"""Self-test for dataset_stats. Plain asserts; prints "OK" on success.

Run by tests/dataset-stats.test.ts as part of `npm test`.
"""

from dataset_stats import distribution, nearest_rank, top_drugs


def test_top_drugs_orders_by_count_then_label() -> None:
    counts = {"1": 5, "2": 9, "3": 9, "4": 1}
    labels = {"1": "delta", "2": "bravo", "3": "Alpha", "4": "charlie"}
    assert top_drugs(counts, labels, n=3) == [
        {"id": "drug:3", "label": "Alpha", "effects": 9},
        {"id": "drug:2", "label": "bravo", "effects": 9},
        {"id": "drug:1", "label": "delta", "effects": 5},
    ]


def test_nearest_rank_quartiles() -> None:
    values = [1, 2, 3, 4, 5, 6, 7, 8]
    assert nearest_rank(values, 0.25) == 2
    assert nearest_rank(values, 0.5) == 4
    assert nearest_rank(values, 0.75) == 6
    assert nearest_rank([7], 0.25) == 7


def test_bucket_boundaries() -> None:
    counts = {"a": 5, "b": 6, "c": 200, "d": 201, "e": 397}
    buckets = {(b["min"], b["max"]): b["count"] for b in distribution(counts)["buckets"]}
    assert buckets[(1, 5)] == 1
    assert buckets[(6, 10)] == 1
    assert buckets[(101, 200)] == 1
    assert buckets[(201, None)] == 2


def test_distribution_excludes_drugs_with_no_listed_effects() -> None:
    result = distribution({"a": 0, "b": 0, "c": 10, "d": 20})
    assert sum(b["count"] for b in result["buckets"]) == 2
    assert result["median"] == 10
    assert result["max"] == 20


if __name__ == "__main__":
    test_top_drugs_orders_by_count_then_label()
    test_nearest_rank_quartiles()
    test_bucket_boundaries()
    test_distribution_excludes_drugs_with_no_listed_effects()
    print("OK")
