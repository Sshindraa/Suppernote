"""Agrégation et rapport Markdown."""
from __future__ import annotations

import statistics


def _rate(p, n):
    return None if not n else p / float(n)


def _fmt_rate(p, n):
    return "n/a (0 run noté)" if not n else "%d/%d = %.0f %%" % (p, n, 100.0 * p / n)


def _fmt_money(v):
    return "n/a" if v is None else "%.4f $" % v


def rec_cost(r, *, billed=False):
    """Coût USD des réponses enregistrées, ou None si incomplet."""
    calls = ([r["producer"]] if r.get("producer") else []) + r.get("judge_calls", [])
    if billed:
        if r.get("status") == "errored":
            return None
        parts = [c.get("billed_usd") for c in calls if c.get("backend") == "openrouter"]
    else:
        parts = [c.get("cost_usd") for c in calls]
    if any(p is None for p in parts):
        return None
    return round(sum(parts), 8)


def compute_summary(records, rubric):
    ids = [c["id"] for c in rubric["criteria"]]
    summary = {"splits": {}, "throttles": [], "errored": [], "totals": {}}
    for split in ("dev", "heldout"):
        recs = [r for r in records if r["split"] == split]
        if not recs:
            continue
        # Un run noté = status « ok », même si le score pondéré est incomplet (FAIL déjà prouvé
        # par un contrôle déterministe alors que le juge était indisponible). JUDGE_ERROR ne couvre
        # que les runs dont l'issue dépendait réellement du juge.
        scored = [r for r in recs if r["status"] == "ok"]
        passed = [r for r in scored if r["verdict"] == "PASS"]
        crit = {}
        for cid in ids:
            vals = [r["criteria"][cid]["verdict"] for r in recs if r.get("criteria") and cid in r["criteria"]]
            crit[cid] = {"pass": vals.count("PASS"), "fail": vals.count("FAIL"), "judge_error": vals.count("JUDGE_ERROR")}
        by_case = {}
        for r in scored:
            by_case.setdefault(r["case_id"], []).append(r)
        flips, stds = 0, []
        per_case = {}
        for cid, rs in sorted(by_case.items()):
            verdicts = [r["verdict"] for r in rs]
            scores = [r["weighted_score"] for r in rs if r.get("weighted_score") is not None]
            sd = statistics.stdev(scores) if len(scores) > 1 else 0.0
            flip = len(set(verdicts)) > 1
            flips += 1 if flip else 0
            stds.append(sd)
            per_case[cid] = {"runs": len(rs), "pass": verdicts.count("PASS"), "flip": flip, "score_std": round(sd, 4), "mean_score": round(sum(scores) / len(scores), 4) if scores else None}
        summary["splits"][split] = {
            "attempted": len(recs),
            "scored": len(scored),
            "pass": len(passed),
            "pass_rate": _rate(len(passed), len(scored)),
            "errored": len([r for r in recs if r["status"] == "errored"]),
            "judge_error": len([r for r in recs if r["status"] == "judge_error"]),
            "criteria": crit,
            "cases": len(by_case),
            "flips": flips,
            "flip_cases_total": len([c for c in by_case.values() if len(c) > 1]),
            "mean_score_std": round(sum(stds) / len(stds), 4) if stds else None,
            "per_case": per_case,
        }
    done = [r for r in records if r.get("producer")]
    costs = [rec_cost(r) for r in records if r.get("producer")]
    known = [c for c in costs if c is not None]
    lat = [(r["producer"].get("latency_s", 0) + sum(j.get("latency_s", 0) for j in r.get("judge_calls", []))) for r in done]
    wall = [r.get("wall_s", 0) for r in done]
    calls = sum(1 for r in done) + sum(len(r.get("judge_calls", [])) for r in records)
    billed = [rec_cost(r, billed=True) for r in records]
    summary["totals"] = {
        "records": len(records),
        "cost_usd_billed": round(sum(c for c in billed if c is not None), 8) if billed and None not in billed else None,
        "model_calls": calls,
        "cost_usd_estimated": round(sum(known), 6) if known else None,
        "cost_complete": len(known) == len(costs),
        "latency_mean_s": round(sum(lat) / len(lat), 2) if lat else None,
        "latency_total_s": round(sum(lat), 2),
        "wall_mean_s": round(sum(wall) / len(wall), 2) if wall else None,
        "wall_total_s": round(sum(wall), 2),
    }
    for r in records:
        for t in r.get("throttles", []):
            summary["throttles"].append(dict(t, case_id=r["case_id"], run=r["run"]))
        if r["status"] == "errored":
            summary["errored"].append({"case_id": r["case_id"], "run": r["run"], "stage": r.get("stage"), "error": r.get("error", "")[:200]})
    summary["wait_total_s"] = sum(t.get("wait_s", 0) for t in summary["throttles"])
    return summary


def worst_failures(records, rubric, n=10):
    mandatory = {c["id"] for c in rubric["criteria"] if c["type"] == "mandatory"}
    fails = []
    for r in records:
        if r["status"] != "ok" or r["verdict"] != "FAIL" or r.get("weighted_score") is None:
            continue
        failed = [(cid, v) for cid, v in r["criteria"].items() if v["verdict"] == "FAIL"]
        n_mand = len([1 for cid, _ in failed if cid in mandatory])
        fails.append((-n_mand, r["weighted_score"], r["case_id"], r["run"], failed))
    fails.sort(key=lambda x: (x[0], x[1], x[2], x[3]))
    return fails[:n]


def render_report(meta, summary, records, rubric):
    L = []
    a = L.append
    a("# Rapport evals contenu — %s" % meta["label"])
    a("")
    a("- **Prompt** : `%s` — sha256 `%s`" % (meta["prompt_name"], meta["prompt_sha256"]))
    a("- **Producteur** : `%s` (backend %s%s)" % (meta["producer"]["model"], meta["producer"]["backend"], "/" + meta["producer"]["provider"] if meta["producer"].get("provider") else ""))
    a("- **Juge** : `%s` (backend %s%s) — %s" % (meta["judge"]["model"], meta["judge"]["backend"], "/" + meta["judge"]["provider"] if meta["judge"].get("provider") else "", meta["family_note"]))
    a("- **Rubric** sha256 `%s`, seuil de cas PASS : %.2f" % (meta["rubric_sha256"][:16], rubric["pass_threshold"]))
    a("- **Date** : %s — runs par cas demandés : %s — split : %s" % (meta["finished_at"], meta["runs_per_case"], meta["split"]))
    a("- **Reproductibilité** : %s" % meta["determinism_note"])
    if meta.get("degraded"):
        a("- ⚠️ **Mode dégradé** : %s" % meta["degraded"])
    if meta.get("incomplete"):
        a("- ⚠️ **Run INCOMPLET** : %s (reprendre avec `--resume`)" % meta["incomplete"])
    t = summary["totals"]
    a("")
    a("## Coût et temps")
    a("")
    backends = {meta["producer"]["backend"], meta["judge"]["backend"]}
    if "openrouter" in backends:
        billed = t.get("cost_usd_billed")
        a("- **Coût facturé OpenRouter : %s** (champ `usage.cost` ; hors erreurs sans relevé)."
          % ("non vérifiable" if billed is None else "%.8f $" % billed))
    else:
        a("- **Coût facturé réel : 0 €** (appels via abonnements Claude Code / ChatGPT-Codex ; aucune clé API).")
    a("- Équivalent API théorique (indicatif, `pricing.json`) : %s%s" % (_fmt_money(t["cost_usd_estimated"]), "" if t["cost_complete"] else " (partiel : prix inconnu pour certains modèles)"))
    a("- Appels modèle : %d — runs (cas × génération) enregistrés : %d" % (t["model_calls"], t["records"]))
    a("- Temps moyen par run : %s s d'appels (%s s mur, attentes de throttle incluses) — total appels %s s, total mur %s s" % (t["latency_mean_s"], t["wall_mean_s"], t["latency_total_s"], t["wall_total_s"]))
    a("")
    a("## Throttles / 429")
    a("")
    if summary["throttles"]:
        a("%d événement(s), attente totale **%d s**." % (len(summary["throttles"]), summary["wait_total_s"]))
        a("")
        a("| cas | run | rôle | attente (s) | annoncée | message |")
        a("|---|---|---|---|---|---|")
        for th in summary["throttles"][:30]:
            a("| %s | %s | %s | %s | %s | %s |" % (th["case_id"], th["run"], th["role"], th["wait_s"], "oui" if th.get("announced") else "backoff", th.get("message", "").replace("|", "/")[:80]))
    else:
        a("Aucun 429 / throttle rencontré.")
    if summary["errored"]:
        a("")
        a("**Runs en erreur (hors pass rate)** : %d" % len(summary["errored"]))
        for e in summary["errored"][:15]:
            a("- %s #%s [%s] %s" % (e["case_id"], e["run"], e.get("stage"), e["error"]))
    for split in ("dev", "heldout"):
        s = summary["splits"].get(split)
        if not s:
            continue
        a("")
        a("## Split %s" % split)
        a("")
        a("- **Pass rate global** : %s (cas PASS = obligatoires OK et score pondéré ≥ %.2f)" % (_fmt_rate(s["pass"], s["scored"]), rubric["pass_threshold"]))
        a("- Runs tentés : %d — notés : %d — en erreur (429/outil, hors taux) : %d — JUDGE_ERROR (hors taux) : %d" % (s["attempted"], s["scored"], s["errored"], s["judge_error"]))
        a("- **Variance entre runs** : %d cas sur %d changent de verdict d'un run à l'autre (flips) ; écart-type moyen du score pondéré par cas : %s" % (s["flips"], s["flip_cases_total"], s["mean_score_std"]))
        a("")
        a("| critère | type | PASS | FAIL | JUDGE_ERROR | pass rate |")
        a("|---|---|---|---|---|---|")
        for c in rubric["criteria"]:
            v = s["criteria"][c["id"]]
            a("| %s | %s | %d | %d | %d | %s |" % (c["id"], c["type"] + (" ×%s" % c["weight"] if c["type"] == "weighted" else ""), v["pass"], v["fail"], v["judge_error"], _fmt_rate(v["pass"], v["pass"] + v["fail"])))
    a("")
    a("## 10 pires échecs")
    a("")
    worst = worst_failures(records, rubric)
    if not worst:
        a("Aucun échec noté.")
    for neg_m, score, cid, run, failed in worst:
        a("- **%s** (run %s) — score pondéré %.2f, %d obligatoire(s) en échec" % (cid, run, score, -neg_m))
        for fid, v in failed:
            a("  - `%s` : %s" % (fid, v["evidence"].replace("\n", " ")[:220]))
    a("")
    return "\n".join(L)
