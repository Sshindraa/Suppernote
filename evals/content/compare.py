#!/usr/bin/env python3
"""Compare deux résultats : python3 evals/content/compare.py results/baseline/<ts>.json results/<variante>/<ts>.json"""
from __future__ import annotations

import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def majority(records):
    """Verdict majoritaire d'un cas sur ses runs notés : PASS, FAIL ou INSTABLE (égalité)."""
    v = [r["verdict"] for r in records if r["status"] == "ok"]
    if not v:
        return None
    p, f = v.count("PASS"), v.count("FAIL")
    return "PASS" if p > f else "FAIL" if f > p else "INSTABLE"


def rate(split_summary, cid=None):
    if cid is None:
        return split_summary["pass_rate"]
    c = split_summary["criteria"][cid]
    n = c["pass"] + c["fail"]
    return None if not n else c["pass"] / float(n)


def pct(x):
    return "n/a" if x is None else "%.0f %%" % (100 * x)


def delta_pts(a, b):
    return None if a is None or b is None else (b - a) * 100


def fmt_delta(d):
    return "n/a" if d is None else "%+.0f pts" % d


def compare(a, b, rubric):
    out = []
    w = out.append
    ma, mb = a["meta"], b["meta"]
    w("# Comparaison %s → %s" % (ma["label"], mb["label"]))
    w("")
    w("| | A (référence) | B (variante) |")
    w("|---|---|---|")
    w("| prompt | `%s` `%s` | `%s` `%s` |" % (ma["prompt_name"], ma["prompt_sha256"][:12], mb["prompt_name"], mb["prompt_sha256"][:12]))
    w("| producteur | %s | %s |" % (ma["producer"]["model"], mb["producer"]["model"]))
    w("| juge | %s | %s |" % (ma["judge"]["model"], mb["judge"]["model"]))
    w("")
    warn = []
    if ma["producer"] != mb["producer"] or ma["judge"] != mb["judge"]:
        warn.append("producteur ou juge différents entre A et B : la comparaison mélange plusieurs variables.")
    if ma["rubric_sha256"] != mb["rubric_sha256"]:
        warn.append("rubric différente entre A et B.")
    if ma["prompt_sha256"] == mb["prompt_sha256"]:
        warn.append("même prompt (sha identique) : le delta mesure uniquement le bruit.")
    for x in warn:
        w("⚠️ %s" % x)
    if warn:
        w("")
    for split in ("dev", "heldout"):
        sa, sb = a["summary"]["splits"].get(split), b["summary"]["splits"].get(split)
        if not sa or not sb:
            continue
        w("## Split %s" % split)
        w("")
        ncases = max(sa["cases"], 1)
        flips = max(sa["flips"], sb["flips"])
        noise = flips / float(ncases)
        d = delta_pts(sa["pass_rate"], sb["pass_rate"])
        w("- **Pass rate global** : %s → %s (**%s**) — notés %d → %d runs" % (pct(sa["pass_rate"]), pct(sb["pass_rate"]), fmt_delta(d), sa["scored"], sb["scored"]))
        w("- Flips observés : A %d, B %d sur %d cas → seuil de bruit = max(flips)/cas = %.0f %%" % (sa["flips"], sb["flips"], ncases, 100 * noise))
        if d is None:
            w("- Verdict : comparaison impossible (aucun run noté d'un côté).")
        elif abs(d) / 100.0 <= noise:
            w("- **différence dans le bruit** : |delta| = %.0f pts ≤ %.0f %% de cas instables entre runs. Ne pas conclure." % (abs(d), 100 * noise))
        else:
            w("- Différence au-dessus du bruit observé (|delta| = %.0f pts > %.0f %%)." % (abs(d), 100 * noise))
        w("")
        w("| critère | type | A | B | delta |")
        w("|---|---|---|---|---|")
        dropped = []
        for c in rubric["criteria"]:
            ra, rb = rate(sa, c["id"]), rate(sb, c["id"])
            dd = delta_pts(ra, rb)
            if c["type"] == "mandatory" and dd is not None and dd < 0:
                dropped.append(c["id"])
            w("| %s | %s | %s | %s | %s |" % (c["id"], c["type"], pct(ra), pct(rb), fmt_delta(dd)))
        w("")
        w("- Critères obligatoires en baisse : %s" % (", ".join(dropped) or "aucun"))
        ra_recs = {}
        rb_recs = {}
        for r in a["records"]:
            if r["split"] == split:
                ra_recs.setdefault(r["case_id"], []).append(r)
        for r in b["records"]:
            if r["split"] == split:
                rb_recs.setdefault(r["case_id"], []).append(r)
        up, down, unstable = [], [], []
        for cid in sorted(set(ra_recs) & set(rb_recs)):
            va, vb = majority(ra_recs[cid]), majority(rb_recs[cid])
            if va is None or vb is None:
                continue
            if "INSTABLE" in (va, vb):
                unstable.append(cid)
            elif va == "FAIL" and vb == "PASS":
                up.append(cid)
            elif va == "PASS" and vb == "FAIL":
                down.append(cid)
        w("- Cas FAIL → PASS (majorité des runs) : %s" % (", ".join(up) or "aucun"))
        w("- Cas PASS → FAIL (majorité des runs) : %s" % (", ".join(down) or "aucun"))
        if unstable:
            w("- Cas à majorité indécidable (égalité de runs) : %s" % ", ".join(unstable))
        only = sorted(set(ra_recs) ^ set(rb_recs))
        if only:
            w("- ⚠️ cas présents d'un seul côté (ignorés) : %s" % ", ".join(only))
        w("")
    ta, tb = a["summary"]["totals"], b["summary"]["totals"]
    w("## Coût et temps")
    w("")
    def billed(meta, totals):
        backends = {meta[role].get("backend") for role in ("producer", "judge")}
        if "openrouter" in backends:
            value = totals.get("cost_usd_billed")
            return "non vérifiable" if value is None else "%.8f $" % value
        return "0 €" if backends <= {"claude", "hermes"} else "non vérifiable"

    w("- Temps moyen par run (appels) : %s s → %s s ; coût facturé : %s → %s." % (ta["latency_mean_s"], tb["latency_mean_s"], billed(ma, ta), billed(mb, tb)))
    w("- Throttles : A %d (attente %d s), B %d (attente %d s)." % (len(a["summary"]["throttles"]), a["summary"]["wait_total_s"], len(b["summary"]["throttles"]), b["summary"]["wait_total_s"]))
    return "\n".join(out) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("a")
    ap.add_argument("b")
    args = ap.parse_args(argv)
    with open(os.path.join(HERE, "rubric.json"), encoding="utf-8") as f:
        rubric = json.load(f)
    print(compare(load(args.a), load(args.b), rubric))
    return 0


if __name__ == "__main__":
    sys.exit(main())
