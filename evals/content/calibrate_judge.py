#!/usr/bin/env python3
"""Accord juge / étiquettes humaines-ou-QA sur des sorties figées.

    python3 evals/content/calibrate_judge.py --labels evals/content/calibration/qa-1.json \
        --judge gpt-6.2-sol --judge-backend hermes --provider openai-codex

Rejoue UNIQUEMENT le juge (aucun producteur) sur les sorties du fichier d'étiquettes, fusionne avec les
contrôles déterministes comme le fait le harnais, puis compare critère par critère aux étiquettes.
Code de sortie : 0 si chaque critère comparé atteint la cible d'accord, 1 sinon, 2 configuration.

Format des étiquettes : voir calibration/qa-1.json (`items[].case_id`, `output`, `labels{critère: {verdict}}`).
Seul le split dev est lu. N'ajouter aucune sortie de ces fichiers dans un prompt : voir README.
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import judge as judge_mod
import llm
import loader
import scoring

DEFAULT_TARGET = 0.9


def load_labels(path):
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    items = doc.get("items")
    if not isinstance(items, list) or not items:
        raise ValueError("%s : aucune entrée `items`" % path)
    seen = set()
    for it in items:
        for k in ("id", "case_id", "output", "labels"):
            if k not in it:
                raise ValueError("%s : entrée sans %r" % (path, k))
        if it["id"] in seen:
            raise ValueError("%s : id en double %s" % (path, it["id"]))
        seen.add(it["id"])
        for cid, lab in it["labels"].items():
            if lab.get("verdict") not in ("PASS", "FAIL"):
                raise ValueError("%s : %s %s verdict invalide" % (path, it["id"], cid))
    return doc


def compare_verdicts(items, results, criteria=None):
    """results : {item_id: {critère: 'PASS'|'FAIL'|'JUDGE_ERROR'}}.

    Retourne {critère: {"agree": n, "total": n, "rate": f, "disagreements": [...]}}.
    Un JUDGE_ERROR ou un critère absent compte comme désaccord : jamais d'accord par défaut.
    """
    stats = {}
    for it in items:
        got = results.get(it["id"], {})
        for cid, lab in it["labels"].items():
            if criteria and cid not in criteria:
                continue
            s = stats.setdefault(cid, {"agree": 0, "total": 0, "disagreements": []})
            s["total"] += 1
            verdict = got.get(cid, "ABSENT")
            if verdict == lab["verdict"]:
                s["agree"] += 1
            else:
                s["disagreements"].append({"id": it["id"], "label": lab["verdict"], "harness": verdict})
    for s in stats.values():
        s["rate"] = s["agree"] / s["total"] if s["total"] else 0.0
    return stats


def judge_items(items, cases, rubric, spec, call, timeout_s=300):
    """Rejoue le juge puis fusionne avec les contrôles déterministes.

    Retourne ({id: {critère: verdict}}, {id: erreur}, {id: {critère: evidence}}).
    """
    results, errors, evidence = {}, {}, {}
    for it in items:
        case = cases[it["case_id"]]
        jr = judge_mod.judge_case(case, it["output"], rubric, spec, call, timeout_s)
        ev = scoring.evaluate(case, it["output"], rubric, jr)
        results[it["id"]] = {cid: c["verdict"] for cid, c in ev["criteria"].items()}
        evidence[it["id"]] = {cid: c["evidence"] for cid, c in ev["criteria"].items()}
        if jr["error"]:
            errors[it["id"]] = jr["error"]
    return results, errors, evidence


def format_report(stats, target, errors=None):
    lines = ["%-26s %-9s %s" % ("critère", "accord", "désaccords (étiquette → harnais)")]
    ok = True
    for cid in sorted(stats):
        s = stats[cid]
        flag = "" if s["rate"] >= target else "  < cible %.0f %%" % (target * 100)
        ok = ok and s["rate"] >= target
        det = "; ".join("%s (%s → %s)" % (d["id"], d["label"], d["harness"]) for d in s["disagreements"])
        lines.append("%-26s %d/%d%s  %s" % (cid, s["agree"], s["total"], flag, det))
    for k, v in sorted((errors or {}).items()):
        lines.append("JUDGE_ERROR %s : %s" % (k, v))
    return "\n".join(lines), ok


def main(argv=None, call=None):
    ap = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    ap.add_argument("--labels", required=True)
    ap.add_argument("--judge", help="modèle juge")
    ap.add_argument("--judge-backend", choices=["hermes", "claude", "openrouter"], default="hermes")
    ap.add_argument("--provider", default="openai-codex")
    ap.add_argument("--criteria", help="liste séparée par des virgules (défaut : tous les critères étiquetés)")
    ap.add_argument("--target", type=float)
    ap.add_argument("--timeout-s", type=int, default=300)
    ap.add_argument("--out", help="écrit les verdicts bruts (JSON) dans ce fichier")
    ap.add_argument("--rubric", default=os.path.join(loader.HERE, "rubric.json"), help="rubric à appliquer (défaut : celle du harnais)")
    a = ap.parse_args(argv)
    try:
        doc = load_labels(a.labels)
        cases = {c["id"]: c for c in loader.load_split("dev")}
        missing = sorted({it["case_id"] for it in doc["items"]} - set(cases))
        if missing:
            raise ValueError("cas hors split dev : %s" % ", ".join(missing))
        with open(a.rubric, encoding="utf-8") as f:
            rubric = json.load(f)
    except (OSError, ValueError) as e:
        print("[calibrate] configuration : %s" % e, file=sys.stderr)
        return 2
    model = a.judge or ("gpt-6.2-sol" if a.judge_backend == "hermes" else "openai/gpt-5-mini")
    spec = llm.ModelSpec(a.judge_backend, model, a.provider if a.judge_backend == "hermes" else None)
    target = a.target if a.target is not None else doc.get("target_agreement", DEFAULT_TARGET)
    call = call or (lambda s, system, user, t: llm.call_with_backoff(s, system, user, t, role="judge"))
    try:
        results, errors, evidence = judge_items(doc["items"], cases, rubric, spec, call, a.timeout_s)
    except llm.LLMError as e:
        print("[calibrate] appel juge : %s" % e, file=sys.stderr)
        return 3
    criteria = [c.strip() for c in a.criteria.split(",")] if a.criteria else None
    stats = compare_verdicts(doc["items"], results, criteria)
    text, ok = format_report(stats, target, errors)
    print("juge = %s/%s ; %d sorties ; cible %.0f %%\n%s" % (spec.backend, spec.model, len(doc["items"]), target * 100, text))
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump({"judge": spec.model, "results": results, "evidence": evidence, "stats": stats, "errors": errors}, f, ensure_ascii=False, indent=1)
    return 0 if ok and not errors else 1


if __name__ == "__main__":
    sys.exit(main())
