#!/usr/bin/env python3
"""Calibration des contrôles déterministes : ils doivent (presque) tous laisser passer les textes réellement livrés.

    python3 evals/content/check_references.py [--split dev]

Chaque FAIL listé est soit un vrai défaut de la référence, soit un faux positif du contrôle à corriger.
N'appelle aucun modèle. Par défaut sur dev uniquement (les références held-out ne servent pas à régler les contrôles).
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import checks
import loader


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", default="dev", choices=["dev", "heldout", "all"])
    a = ap.parse_args(argv)
    with open(os.path.join(loader.HERE, "rubric.json"), encoding="utf-8") as f:
        rubric = json.load(f)
    cases = loader.load_split(a.split)
    fails = 0
    totals = {}
    for case in cases:
        res = checks.run_deterministic(case, case["reference"], rubric)
        for cid, r in res.items():
            totals.setdefault(cid, [0, 0])[0 if r["verdict"] == "PASS" else 1] += 1
            if r["verdict"] == "FAIL":
                fails += 1
                print("%-45s %-22s %s" % (case["id"], cid, r["evidence"][:150]))
    print("\n%d cas (%s) — références vs contrôles déterministes :" % (len(cases), a.split))
    for cid, (p, f) in sorted(totals.items()):
        print("  %-22s PASS %2d  FAIL %2d" % (cid, p, f))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
