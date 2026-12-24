"""Chargement des cas. `--split dev` ne lit JAMAIS le dossier heldout."""
from __future__ import annotations

import glob
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
CASES_DIR = os.path.join(HERE, "cases")
REQUIRED = ("id", "canal", "brief", "data", "must_include", "length", "reference")


class CaseError(ValueError):
    pass


def validate_case(case, path="?"):
    for k in REQUIRED:
        if k not in case:
            raise CaseError("%s : champ manquant %r" % (path, k))
    if case["canal"] not in ("email", "sms"):
        raise CaseError("%s : canal invalide %r" % (path, case["canal"]))
    need = ("subject_max", "body_max_chars") if case["canal"] == "email" else ("sms_max_chars",)
    for k in need:
        if not isinstance(case["length"].get(k), int):
            raise CaseError("%s : length.%s manquant" % (path, k))


def splits_for(split):
    return {"dev": ["dev"], "heldout": ["heldout"], "all": ["dev", "heldout"]}[split]


def load_split(split, cases_dir=None):
    """Charge uniquement les dossiers du split demandé."""
    cases_dir = cases_dir or CASES_DIR
    cases = []
    for name in splits_for(split):
        for path in sorted(glob.glob(os.path.join(cases_dir, name, "*.json"))):
            with open(path, encoding="utf-8") as f:
                case = json.load(f)
            validate_case(case, path)
            case["split"] = name
            case["_path"] = path
            cases.append(case)
    return cases


def select(cases, ids=None, limit=None):
    if ids:
        wanted = [i.strip() for i in ids if i.strip()]
        picked = [c for c in cases if any(c["id"] == w or c["id"].startswith(w + "-") for w in wanted)]
        missing = [w for w in wanted if not any(c["id"] == w or c["id"].startswith(w + "-") for c in cases)]
        if missing:
            raise CaseError("cas introuvable(s) dans le split : %s" % ", ".join(missing))
        cases = picked
    if limit:
        cases = cases[:limit]
    return cases


def producer_view(case):
    """Seul ce que le producteur a le droit de voir : jamais reference, must_include, id d'un autre cas."""
    return {"canal": case["canal"], "brief": case["brief"], "data": case["data"], "length": case["length"]}
