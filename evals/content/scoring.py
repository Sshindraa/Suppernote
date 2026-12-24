"""Score d'un run (un cas × une génération) à partir des verdicts déterministes et du juge."""
from __future__ import annotations

import checks


def merge_criteria(rubric, det, judged):
    """det : {id: res}, judged : {id: res} ou None (juge en erreur / pas encore appelé)."""
    out = {}
    for c in rubric["criteria"]:
        cid, method = c["id"], c["method"]
        d, j = det.get(cid), (judged or {}).get(cid)
        if method == "deterministic":
            out[cid] = dict(d, source="deterministic")
        elif method == "judge":
            out[cid] = dict(j, source="judge") if j else {"verdict": "JUDGE_ERROR", "evidence": "juge indisponible ou JSON invalide", "source": "judge"}
        else:  # deterministic+judge : un FAIL de l'un ou de l'autre suffit
            if d and d["verdict"] == "FAIL":
                ev = "[auto] " + d["evidence"] + ((" | [juge] " + j["evidence"]) if j and j["verdict"] == "FAIL" else "")
                out[cid] = {"verdict": "FAIL", "evidence": ev, "source": "deterministic+judge"}
            elif not j:
                out[cid] = {"verdict": "JUDGE_ERROR", "evidence": "contrôle auto OK, juge indisponible", "source": "deterministic+judge"}
            else:
                out[cid] = {"verdict": j["verdict"], "evidence": "[juge] " + j["evidence"], "source": "deterministic+judge"}
    return out


def case_outcome(rubric, criteria):
    """Retourne (verdict, weighted_score). verdict : PASS | FAIL | JUDGE_ERROR.

    Règle d'arbitrage (fusion QA du 06/12) : un échec **déjà prouvé** par un contrôle déterministe
    reste un FAIL, même si le juge est indisponible — sinon un cas certainement mauvais sortirait du
    taux et gonflerait artificiellement le pass rate. JUDGE_ERROR est réservé aux runs dont l'issue
    dépend réellement du juge.
    """
    weighted = [c for c in rubric["criteria"] if c["type"] == "weighted"]
    total = float(sum(c["weight"] for c in weighted))
    mandatory_fail = any(criteria[c["id"]]["verdict"] == "FAIL" for c in rubric["criteria"] if c["type"] == "mandatory")
    any_error = any(v["verdict"] == "JUDGE_ERROR" for v in criteria.values())
    proven_fail = any(
        v["verdict"] == "FAIL"
        and (v.get("source") == "deterministic" or str(v.get("evidence", "")).startswith("[auto]"))
        for v in criteria.values()
    )
    if any_error and not proven_fail:
        # JUDGE_ERROR prime : le run n'est pas noté (hors taux), le détail déterministe reste lisible.
        return "JUDGE_ERROR", None
    # Un critère en erreur ne peut pas être considéré comme PASS : le score reste un minorant.
    score = sum(c["weight"] for c in weighted if criteria[c["id"]]["verdict"] == "PASS") / total
    if any_error and proven_fail:
        score = None  # FAIL certain, mais le score pondéré resterait incomplet
    if mandatory_fail:
        return "FAIL", score
    return ("PASS" if score is not None and score >= rubric["pass_threshold"] else "FAIL"), score


def evaluate(case, output, rubric, judge_result):
    """judge_result : retour de judge.judge_case ou None."""
    det = checks.run_deterministic(case, output, rubric)
    judged = judge_result["verdicts"] if judge_result else None
    criteria = merge_criteria(rubric, det, judged)
    verdict, score = case_outcome(rubric, criteria)
    return {"criteria": criteria, "verdict": verdict, "weighted_score": score}

