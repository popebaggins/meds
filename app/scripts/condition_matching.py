"""Match NLM RxClass MED-RT may_treat disease classes to MedDRA effect names.

A disease class is matched to an effect by exact string equality after
normalizing whitespace and case (the same semantics as
prototype/build_data.py and prototype/cost/build_full.py). This is a crude
match: MED-RT's disease-class vocabulary is patchy and does not use MedDRA
IDs, so some real indications have no matching class name or no matching
MedDRA term (see app/README.md's "Condition edges" section for a documented
example). A class name matching more than one effect id (ambiguous) produces
an edge to every matching id, rather than guessing which one is intended.
"""


def name_key(name: str) -> str:
    return " ".join((name or "").split()).casefold()


def match_condition_edges(
    class_names_by_ingredient: dict[str, set[str]],
    effect_names: dict[str, str],
) -> set[tuple[str, str]]:
    """Return a set of (effect_id, ingredient_id) condition edges.

    class_names_by_ingredient: ingredient_id -> set of MED-RT DISEASE class
    names associated with it (relaSource=MEDRT, relas=may_treat).
    effect_names: effect_id -> MedDRA effect name, restricted to effects
    that already appear in the graph (i.e. some drug lists them).
    """
    effect_ids_by_name: dict[str, set[str]] = {}
    for effect_id, name in effect_names.items():
        effect_ids_by_name.setdefault(name_key(name), set()).add(effect_id)

    edges: set[tuple[str, str]] = set()
    for ingredient_id, class_names in class_names_by_ingredient.items():
        for class_name in class_names:
            for effect_id in effect_ids_by_name.get(name_key(class_name), ()):
                edges.add((effect_id, ingredient_id))
    return edges
