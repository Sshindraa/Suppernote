#!/usr/bin/env python3
"""Harnais d'evals contenu Suppernote.

    python3 evals/content/run.py --prompt prompts/baseline.md --label baseline [--runs 3]
        [--split dev|heldout|all] [--cases c01,c02] [--limit N] [--resume]
        [--producer M] [--producer-backend auto|claude|hermes] [--judge M] [--judge-backend hermes|claude]
        [--provider openai-codex]

Séquentiel, reprenable (un fichier par cas × run dans runs/<pass>/), tolérant aux 429.
Abonnements par défaut ; backend OpenRouter facturé sur activation explicite.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time

import check_leak
import judge as judge_mod
import llm
import loader
import report
import scoring

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_CLAUDE_PRODUCER = "claude-haiku-5-5"
DEFAULT_FALLBACK_PRODUCER = "gpt-6.1-terra"
DEFAULT_JUDGE = "gpt-6.2-sol"
DEFAULT_OPENROUTER_PRODUCER = "deepseek/deepseek-v4.1-flash-1017"
DEFAULT_OPENROUTER_JUDGE = "openai/gpt-5-mini"
DETERMINISM_NOTE = (
    "ni `claude -p` ni `hermes -z` n'exposent seed ou température : les générations ne sont pas déterministes ; "
    "la variance est mesurée par les runs répétés (flips, écart-type)."
)


def sha256_file(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def build_producer_messages(prompt_text, case):
    """(system, user). Le producteur ne voit ni reference, ni must_include, ni id, ni un autre cas."""
    v = loader.producer_view(case)
    if v["canal"] == "email":
        fmt = (
            "Canal : e-mail. Format de sortie : première ligne « Objet : <objet> » (au plus %d caractères) ; "
            "si le brief demande un préheader, une deuxième ligne « Préheader : <texte> » ; puis une ligne vide et le corps "
            "(au plus %d caractères). Rien d'autre : ni préambule, ni commentaire, ni bloc de code."
            % (v["length"]["subject_max"], v["length"]["body_max_chars"])
        )
    else:
        fmt = (
            "Canal : SMS. Format de sortie strict : un seul message de %d caractères au plus, sans ligne « Objet », "
            "sans préambule ni commentaire."
            % v["length"]["sms_max_chars"]
        )
    user = "BRIEF :\n%s\n\nDATA (JSON) :\n%s\n\n%s" % (v["brief"], json.dumps(v["data"], ensure_ascii=False, indent=1), fmt)
    return prompt_text, user


def spec_dict(spec):
    return {"backend": spec.backend, "model": spec.model, "provider": spec.provider}


# ------------------------------------------------------------------ résolution des modèles

def resolve_models(args, probe=llm.probe, log=print):
    """Retourne (producer, judge, degraded_note|None)."""
    hermes_provider = args.provider
    p_prov = args.producer_provider or hermes_provider
    j_prov = args.judge_provider or hermes_provider
    degraded = None
    backend = args.producer_backend
    if backend == "auto":
        spec = llm.ModelSpec("claude", args.producer or DEFAULT_CLAUDE_PRODUCER, None)
        ok, why = probe(spec)
        if ok:
            producer = spec
        else:
            degraded = "Claude indisponible (%s) → repli sur hermes/%s" % (why, p_prov)
            log("[evals] " + degraded)
            producer = llm.ModelSpec("hermes", args.fallback_producer, p_prov)
    elif backend == "claude":
        producer = llm.ModelSpec("claude", args.producer or DEFAULT_CLAUDE_PRODUCER, None)
    elif backend == "openrouter":
        producer = llm.ModelSpec("openrouter", args.producer or DEFAULT_OPENROUTER_PRODUCER, None)
    else:
        producer = llm.ModelSpec("hermes", args.producer or args.fallback_producer, p_prov)
    j_backend = args.judge_backend
    if args.judge:
        j_model = args.judge
    elif j_backend == "hermes":
        j_model = DEFAULT_JUDGE
    elif j_backend == "openrouter":
        j_model = DEFAULT_OPENROUTER_JUDGE
    else:
        j_model = "claude-sonnet-5-5"
    judge = llm.ModelSpec(j_backend, j_model, j_prov if j_backend == "hermes" else None)
    return producer, judge, degraded


# ------------------------------------------------------------------ stockage

def atomic_write(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def record_path(pass_dir, case_id, n):
    return os.path.join(pass_dir, "%s__%d.json" % (case_id, n))


def load_record(path):
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        return json.load(f)


class Stop(Exception):
    def __init__(self, reason, code):
        super().__init__(reason)
        self.reason, self.code = reason, code


def check_manifest(pass_dir, manifest, resume, force=False):
    mpath = os.path.join(pass_dir, "manifest.json")
    existing = load_record(mpath)
    has_records = os.path.isdir(pass_dir) and any(f.endswith(".json") and f != "manifest.json" for f in os.listdir(pass_dir))
    if existing and not resume and has_records:
        raise Stop("le dossier %s contient déjà des runs : utilisez --resume (même config) ou un autre --pass-name" % pass_dir, 2)
    if existing and resume and not force:
        diffs = [k for k in ("prompt_sha256", "rubric_sha256", "producer", "judge") if existing.get(k) != manifest.get(k)]
        if diffs:
            raise Stop("reprise impossible : configuration différente (%s). Autre --pass-name, ou --force-resume." % ", ".join(diffs), 2)
    os.makedirs(pass_dir, exist_ok=True)
    atomic_write(mpath, manifest)


# ------------------------------------------------------------------ un run (cas × n)

def run_one(case, n, ctx, call, sleep):
    path = record_path(ctx["pass_dir"], case["id"], n)
    rec = load_record(path)
    if rec and rec["status"] == "ok":
        return rec, False
    if rec and rec["status"] == "judge_error" and not ctx["retry_judge_errors"]:
        return rec, False
    t_wall = time.time()
    events = []
    base = {"case_id": case["id"], "split": case["split"], "run": n, "throttles": []}
    rec = dict(rec or base)
    rec["throttles"] = list(rec.get("throttles", []))
    prev_wall = rec.get("wall_s", 0)

    def save(**kw):
        rec.update(kw)
        rec["wall_s"] = round(prev_wall + time.time() - t_wall, 2)
        rec["throttles"] += [dict(e, wait_s=e["wait_s"]) for e in events]
        events[:] = []
        atomic_write(path, rec)

    # 1) producteur (réutilisé si un run précédent est tombé pendant le juge)
    if not rec.get("producer") or not rec.get("output"):
        system, user = build_producer_messages(ctx["prompt_text"], case)
        try:
            resp = call(ctx["producer"], system, user, ctx["timeout_s"], events, "producer")
        except llm.LLMError as e:
            save(status="errored", stage="producer", error=str(e), verdict=None, criteria=None, weighted_score=None)
            return _raise_if_fatal(e, rec)
        meta = {k: v for k, v in resp.items() if k != "text"}
        meta["cost_usd"] = llm.estimate_cost_usd(ctx["pricing"], ctx["producer"].model, resp)
        rec["producer"], rec["output"] = meta, resp["text"]
        save(status="errored", stage="judge", error="juge pas encore appelé")

    # 2) juge
    judge_calls = []

    def judge_call(spec, system, user, timeout_s):
        resp = call(spec, system, user, timeout_s, events, "judge")
        resp = dict(resp)
        resp["cost_usd"] = llm.estimate_cost_usd(ctx["pricing"], spec.model, resp)
        judge_calls.append({k: v for k, v in resp.items() if k != "text"})
        return resp

    try:
        jr = judge_mod.judge_case(case, rec["output"], ctx["rubric"], ctx["judge"], judge_call, ctx["timeout_s"])
    except llm.LLMError as e:
        rec["judge_calls"] = judge_calls
        save(status="errored", stage="judge", error=str(e), verdict=None, criteria=None, weighted_score=None)
        return _raise_if_fatal(e, rec)
    ev = scoring.evaluate(case, rec["output"], ctx["rubric"], jr)
    rec["judge_calls"] = judge_calls
    save(
        status="judge_error" if ev["verdict"] == "JUDGE_ERROR" else "ok",
        stage="done",
        error=jr["error"],
        verdict=ev["verdict"],
        criteria=ev["criteria"],
        weighted_score=ev["weighted_score"],
        judge_calls=judge_calls,
        judge_attempts=jr["attempts"],
    )
    rec["cost_usd"] = report.rec_cost(rec)
    atomic_write(path, rec)
    return rec, True


def _raise_if_fatal(e, rec):
    if e.kind in ("auth", "provider_refused"):
        raise Stop("%s — %s" % (e.kind, e.message), 4)
    if e.kind in ("throttle_long", "throttle"):
        raise Stop("limite de débit : %s" % e.message, 3)
    return rec, True


def run_eval(cases, ctx, call_fn=None, sleep=time.sleep, log=print):
    """Boucle séquentielle, cas par cas (tous les runs d'un cas avant le suivant).

    Retourne (records, incomplete_reason|None, exit_code). 3 = limite de débit / plafond / erreurs, 4 = auth.
    """
    if call_fn is None:
        def call_fn(spec, system, user, timeout_s, events, role):
            return llm.call_with_backoff(spec, system, user, timeout_s, ctx["max_wait_s"], sleep=sleep, events=events, role=role)

    spent, consecutive_errors = 0.0, 0
    for rec in ctx.get("existing_records", []):
        spent += report.rec_cost(rec) or 0
    for case in cases:
        for n in range(1, ctx["runs"] + 1):
            if spent * ctx["usd_to_eur"] > ctx["max_cost_eur"]:
                return collect(cases, ctx), "plafond --max-cost-eur %.2f atteint (équivalent API estimé)" % ctx["max_cost_eur"], 3
            try:
                rec, fresh = run_one(case, n, ctx, call_fn, sleep)
            except Stop as s:
                return collect(cases, ctx), s.reason, s.code
            if fresh:
                spent += report.rec_cost(rec) or 0
                log("[evals] %s #%d → %s%s (%.1fs)" % (case["id"], n, rec["status"], (" " + str(rec["verdict"])) if rec.get("verdict") else " : " + str(rec.get("error", ""))[:100], rec.get("wall_s", 0)))
                consecutive_errors = consecutive_errors + 1 if rec["status"] == "errored" else 0
                if consecutive_errors >= ctx["max_consecutive_errors"]:
                    return collect(cases, ctx), "%d erreurs consécutives (dernière : %s)" % (consecutive_errors, str(rec.get("error"))[:120]), 3
    return collect(cases, ctx), None, 0


def collect(cases, ctx):
    out = []
    for case in cases:
        for n in range(1, ctx["runs"] + 1):
            r = load_record(record_path(ctx["pass_dir"], case["id"], n))
            if r:
                out.append(r)
    return out


# ------------------------------------------------------------------ sortie

def write_results(meta, records, rubric, results_dir, label):
    summary = report.compute_summary(records, rubric)
    ts = time.strftime("%Y%m%d-%H%M%S")
    out_dir = os.path.join(results_dir, label)
    os.makedirs(out_dir, exist_ok=True)
    data = {"meta": meta, "summary": summary, "records": records}
    jpath = os.path.join(out_dir, ts + ".json")
    atomic_write(jpath, data)
    md = report.render_report(meta, summary, records, rubric)
    mpath = os.path.join(out_dir, ts + ".report.md")
    for p in (mpath, os.path.join(out_dir, "report.md")):
        with open(p, "w", encoding="utf-8") as f:
            f.write(md)
    return jpath, mpath, summary, md


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description="Evals contenu Suppernote (séquentiel, reprenable, abonnements par défaut)")
    ap.add_argument("--prompt", required=True, help="fichier prompt système (relatif à evals/content ou absolu)")
    ap.add_argument("--label", required=True)
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--split", choices=["dev", "heldout", "all"], default="dev")
    ap.add_argument("--cases", help="ids ou préfixes séparés par des virgules, ex. c01,c02")
    ap.add_argument("--limit", type=int, help="ne traite que les N premiers cas (lots)")
    ap.add_argument("--resume", action="store_true", help="reprend le dossier runs/<pass> sans refaire ce qui existe")
    ap.add_argument("--force-resume", action="store_true", help="reprend même si la configuration diffère (déconseillé)")
    ap.add_argument("--retry-judge-errors", action="store_true")
    ap.add_argument("--pass-name", help="nom du dossier runs/<pass> (défaut : label)")
    ap.add_argument("--producer", help="modèle producteur (défaut : %s ; en repli : --fallback-producer)" % DEFAULT_CLAUDE_PRODUCER)
    ap.add_argument("--producer-backend", choices=["auto", "claude", "hermes", "openrouter"], default="auto", help="auto = claude si la session est valide, sinon hermes/openai-codex. openrouter = facturé au token (sur décision explicite)")
    ap.add_argument("--fallback-producer", default=DEFAULT_FALLBACK_PRODUCER)
    ap.add_argument("--judge", help="modèle juge (défaut : %s en hermes, %s en openrouter)" % (DEFAULT_JUDGE, DEFAULT_OPENROUTER_JUDGE))
    ap.add_argument("--judge-backend", choices=["hermes", "claude", "openrouter"], default="hermes")
    ap.add_argument("--provider", default="openai-codex", help="provider Hermes par défaut (abonnement uniquement)")
    ap.add_argument("--producer-provider")
    ap.add_argument("--judge-provider")
    ap.add_argument("--max-cost-eur", type=float, default=3.0, help="plafond sur l'équivalent API estimé (coût facturé réel : 0)")
    ap.add_argument("--max-wait-s", type=int, default=900, help="attente max sur un 429 annoncé ; au-delà, arrêt propre (reprendre avec --resume)")
    ap.add_argument("--timeout-s", type=int, default=300)
    ap.add_argument("--max-consecutive-errors", type=int, default=3)
    ap.add_argument("--skip-leak-check", action="store_true")
    ap.add_argument("--cases-dir")
    ap.add_argument("--results-dir")
    ap.add_argument("--runs-dir")
    args_list = list(sys.argv[1:] if argv is None else argv)
    if args_list and args_list[0] == "--":  # `pnpm evals -- --prompt ...` peut transmettre le `--`
        args_list = args_list[1:]
    return ap.parse_args(args_list)


def main(argv=None, probe=llm.probe, call=None, sleep=time.sleep):
    args = parse_args(argv)
    prompt_path = args.prompt if os.path.isabs(args.prompt) else os.path.join(HERE, args.prompt)
    if not os.path.isfile(prompt_path):
        print("prompt introuvable : %s" % prompt_path, file=sys.stderr)
        return 2
    with open(prompt_path, encoding="utf-8") as f:
        prompt_text = f.read()
    with open(os.path.join(HERE, "rubric.json"), encoding="utf-8") as f:
        rubric = json.load(f)
    with open(os.path.join(HERE, "pricing.json"), encoding="utf-8") as f:
        pricing = json.load(f)

    # anti-fuite held-out : toujours, avant le moindre appel modèle
    if not args.skip_leak_check:
        try:
            leaks, n_cases, n_files = check_leak.check(prompt_path, cases_dir=args.cases_dir)
        except (OSError, ValueError, loader.CaseError) as e:
            print("[evals] anti-fuite impossible : %s" % e, file=sys.stderr)
            return 2
        if leaks:
            for l in leaks:
                print("FUITE held-out : %s dans %s [%s]" % (l["case"], l["file"], l["kind"]), file=sys.stderr)
            return 1
        print("[evals] anti-fuite OK (%d cas held-out, %d fichier(s))" % (n_cases, n_files))

    try:
        cases = loader.select(loader.load_split(args.split, args.cases_dir), args.cases.split(",") if args.cases else None, args.limit)
    except (loader.CaseError, OSError, ValueError) as e:
        print("cas : %s" % e, file=sys.stderr)
        return 2
    if not cases:
        print("aucun cas à traiter (split=%s) — EVALS-1 a-t-il commité des cas ?" % args.split, file=sys.stderr)
        return 2

    try:
        producer, judge, degraded = resolve_models(args, probe)
        for spec in (producer, judge):
            llm.check_provider_allowed(spec)
        same_family, family_note = judge_mod.assert_distinct(producer, judge)
    except (llm.LLMError, judge_mod.JudgeConfigError) as e:
        print("configuration modèles : %s" % e, file=sys.stderr)
        return 2
    if same_family:
        degraded = (degraded + " ; " if degraded else "") + family_note

    runs_root = args.runs_dir or os.path.join(HERE, "runs")
    pass_dir = os.path.join(runs_root, args.pass_name or args.label)
    manifest = {
        "label": args.label,
        "prompt_name": os.path.basename(prompt_path),
        "prompt_sha256": hashlib.sha256(prompt_text.encode("utf-8")).hexdigest(),
        "rubric_sha256": sha256_file(os.path.join(HERE, "rubric.json")),
        "producer": spec_dict(producer),
        "judge": spec_dict(judge),
    }
    try:
        check_manifest(pass_dir, manifest, args.resume, args.force_resume)
    except Stop as s:
        print(s.reason, file=sys.stderr)
        return s.code

    ctx = {
        "pass_dir": pass_dir, "prompt_text": prompt_text, "rubric": rubric, "pricing": pricing,
        "producer": producer, "judge": judge, "runs": args.runs, "timeout_s": args.timeout_s,
        "max_wait_s": args.max_wait_s, "max_cost_eur": args.max_cost_eur, "usd_to_eur": pricing.get("usd_to_eur", 1.0),
        "retry_judge_errors": args.retry_judge_errors, "max_consecutive_errors": args.max_consecutive_errors,
    }
    ctx["existing_records"] = collect(cases, ctx)
    print("[evals] producteur=%s/%s juge=%s/%s %s" % (producer.backend, producer.model, judge.backend, judge.model, family_note))
    print("[evals] %d cas × %d run(s), split=%s, séquentiel" % (len(cases), args.runs, args.split))

    records, incomplete, code = run_eval(cases, ctx, call, sleep)
    meta = dict(
        manifest,
        finished_at=time.strftime("%Y-%m-%d %H:%M:%S"),
        runs_per_case=args.runs,
        split=args.split,
        cases=[c["id"] for c in cases],
        degraded=degraded,
        incomplete=incomplete,
        family_note=family_note,
        determinism_note=DETERMINISM_NOTE,
        argv=sys.argv[1:] if argv is None else list(argv),
    )
    jpath, mpath, summary, md = write_results(meta, records, rubric, args.results_dir or os.path.join(HERE, "results"), args.label)
    print(md)
    print("\n[evals] JSON : %s\n[evals] rapport : %s" % (jpath, mpath))
    if incomplete:
        print("[evals] INCOMPLET : %s — relancer avec --resume" % incomplete, file=sys.stderr)
    return code


if __name__ == "__main__":
    sys.exit(main())
