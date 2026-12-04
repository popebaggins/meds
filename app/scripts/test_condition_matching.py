#!/usr/bin/env python3
"""Self-test for condition_matching.match_condition_edges.

Plain asserts, no pytest dependency, run via `python3 test_condition_matching.py`
(exit 0 and "OK" on success). Invoked from tests/condition-matching.test.ts so
it runs as part of `npm test`.
"""

from condition_matching import match_condition_edges, name_key


def test_matched_case_normalizes_whitespace_and_case() -> None:
    edges = match_condition_edges(
        {"drug-a": {"  HYPERTENSION  "}},
        {"effect-hypertension": "Hypertension", "effect-other": "Headache"},
    )
    assert edges == {("effect-hypertension", "drug-a")}


def test_unmatched_class_name_produces_no_edge() -> None:
    edges = match_condition_edges(
        {"drug-b": {"Some Unmapped Rare Disease"}},
        {"effect-hypertension": "Hypertension"},
    )
    assert edges == set()


def test_ambiguous_name_matches_every_effect_id_with_that_name() -> None:
    edges = match_condition_edges(
        {"drug-c": {"Migraine"}},
        {"effect-migraine-1": "Migraine", "effect-migraine-2": "Migraine"},
    )
    assert edges == {("effect-migraine-1", "drug-c"), ("effect-migraine-2", "drug-c")}


def test_name_key_collapses_whitespace_and_case() -> None:
    assert name_key("  Nausea  and   Vomiting ") == "nausea and vomiting"
    assert name_key("NAUSEA") == name_key("nausea")


if __name__ == "__main__":
    test_matched_case_normalizes_whitespace_and_case()
    test_unmatched_class_name_produces_no_edge()
    test_ambiguous_name_matches_every_effect_id_with_that_name()
    test_name_key_collapses_whitespace_and_case()
    print("OK")
