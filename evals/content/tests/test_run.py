import contextlib
import copy
import glob
import io
import json
import os
import tempfile
import unittest

import helpers
import compare
import llm
import run

PROMPT = "Tu es rédacteur pour Suppernote. Réponds uniquement par le texte à envoyer."
BAD_EMAIL = "Objet : Essai\n\nTu peux choisir ta formule, ton essai coûte 49 € par mois."


class Env:
    """Dossiers temporaires + faux modèle. Aucun appel réel."""

    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory()
        r = self.tmp.name
        self.cases, self.runs, self.results = (os.path.join(r, d) for d in ("cases", "runs", "results"))
        self.prompt = os.path.join(r, "p.md")
        with open(self.prompt, "w", encoding="utf-8") as f:
            f.write(PROMPT)
        self.calls = []
        self.producer_texts = [helpers.GOOD_EMAIL]
        self.judge_text = helpers.ALL_PASS_JUDGE
        self.fail_on = {}  # n° d'appel -> LLMError

    def add_cases(self, dev=1, heldout=0):
        base = helpers.fixture("FIXTURE_email.json")
        mk = lambda i, split: dict(copy.deepcopy(base), id="FIXTURE-%s-%02d" % (split, i), split=split)
        helpers.write_case_dir(self.cases, [mk(i, "dev") for i in range(dev)], [mk(i, "heldout") for i in range(heldout)])

    def call(self, spec, system, user, timeout_s, events, role):
        self.calls.append((role, spec.model, system, user))
        n = len(self.calls)
        if n in self.fail_on:
            raise self.fail_on[n]
        if role == "producer":
            k = len([c for c in self.calls if c[0] == "producer"]) - 1
            return helpers.fake_resp(self.producer_texts[k % len(self.producer_texts)], model=spec.model)
        return helpers.fake_resp(self.judge_text, model=spec.model)

    def argv(self, *extra, label="t"):
        return ["--prompt", self.prompt, "--label", label, "--cases-dir", self.cases, "--runs-dir", self.runs,
                "--results-dir", self.results, "--producer-backend", "claude", "--skip-leak-check"] + list(extra)

    def run(self, *extra, probe=None, label="t"):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            rc = run.main(self.argv(*extra, label=label), probe=probe or (lambda s: (True, "ok")), call=self.call, sleep=lambda s: None)
        return rc, out.getvalue()

    def latest(self, label="t"):
        files = sorted(f for f in glob.glob(os.path.join(self.results, label, "*.json")))
        with open(files[-1], encoding="utf-8") as f:
            return json.load(f)


class EndToEnd(unittest.TestCase):
    def setUp(self):
        self.env = Env()
        self.env.add_cases(dev=2, heldout=1)

    def tearDown(self):
        self.env.tmp.cleanup()

    def test_run_complet_ecrit_json_et_rapport(self):
        rc, out = self.env.run("--runs", "2")
        self.assertEqual(rc, 0, out)
        data = self.env.latest()
        self.assertEqual(len(data["records"]), 4)  # 2 cas dev × 2 runs, heldout non chargé
        self.assertTrue(all(r["split"] == "dev" for r in data["records"]))
        self.assertEqual(data["summary"]["splits"]["dev"]["pass_rate"], 1.0, [r["criteria"] for r in data["records"]])
        self.assertIn("sha256", out)
        self.assertIn(data["meta"]["prompt_sha256"], out)
        self.assertIn("Coût facturé réel : 0 €", out)
        self.assertIn("claude-haiku-5-5", out)
        self.assertTrue(os.path.exists(os.path.join(self.env.results, "t", "report.md")))

    def test_le_producteur_ne_voit_ni_reference_ni_must_include_ni_id(self):
        self.env.run("--runs", "1", "--limit", "1")
        producer_calls = [c for c in self.env.calls if c[0] == "producer"]
        self.assertTrue(producer_calls)
        for _, _, system, user in producer_calls:
            blob = (system or "") + user
            self.assertNotIn("FIXTURE DE TEST — texte de référence", blob)
            self.assertNotIn("FIXTURE-dev-00", blob)
            self.assertNotIn("must_include", blob)
            self.assertIn("Chez Marco", blob)  # data bien transmise
        judge_calls = [c for c in self.env.calls if c[0] == "judge"]
        for _, _, system, user in judge_calls:
            self.assertNotIn("texte de référence factice", system + user)

    def test_split_heldout_charge_seulement_heldout(self):
        rc, _ = self.env.run("--split", "heldout", "--runs", "1")
        self.assertEqual(rc, 0)
        self.assertEqual({r["split"] for r in self.env.latest()["records"]}, {"heldout"})

    def test_limit_lance_un_lot(self):
        rc, _ = self.env.run("--runs", "1", "--limit", "1")
        self.assertEqual(rc, 0)
        self.assertEqual(len(self.env.latest()["records"]), 1)

    def test_echec_deterministe_donne_fail_et_cause(self):
        self.env.producer_texts = [BAD_EMAIL]
        rc, out = self.env.run("--runs", "1", "--limit", "1")
        data = self.env.latest()
        r = data["records"][0]
        self.assertEqual(r["verdict"], "FAIL")
        self.assertEqual(r["criteria"]["M2_vouvoiement"]["verdict"], "FAIL")
        self.assertEqual(r["criteria"]["M3_aucune_invention"]["verdict"], "FAIL")
        self.assertIn("tutoiement", out)

    def test_flip_detecte_entre_runs(self):
        self.env.producer_texts = [helpers.GOOD_EMAIL, BAD_EMAIL, helpers.GOOD_EMAIL]
        self.env.run("--runs", "3", "--cases", "FIXTURE-dev-00")
        s = self.env.latest()["summary"]["splits"]["dev"]
        self.assertEqual((s["flips"], s["flip_cases_total"]), (1, 1))
        self.assertGreater(s["mean_score_std"], 0)

    def test_juge_json_invalide_est_judge_error_hors_taux(self):
        self.env.judge_text = "pas du json"
        rc, out = self.env.run("--runs", "1", "--limit", "1")
        r = self.env.latest()["records"][0]
        self.assertEqual(r["status"], "judge_error")
        s = self.env.latest()["summary"]["splits"]["dev"]
        self.assertEqual((s["scored"], s["judge_error"], s["pass"]), (0, 1, 0))
        self.assertEqual(len([c for c in self.env.calls if c[0] == "judge"]), 2)  # 1 retry

    def test_juge_invalide_plus_obligatoire_en_echec_reste_un_fail_et_le_rapport_est_disponible(self):
        # Régression QA : le run ne doit ni sortir du taux (FAIL déterministe prouvé), ni planter le rapport.
        self.env.producer_texts = [BAD_EMAIL]
        self.env.judge_text = "pas du json"
        rc, out = self.env.run("--runs", "1", "--cases", "FIXTURE-dev-00")
        self.assertEqual(rc, 0, out)
        data = self.env.latest()
        r = data["records"][0]
        self.assertEqual((r["status"], r["verdict"], r["weighted_score"]), ("ok", "FAIL", None))
        self.assertEqual(r["criteria"]["M2_vouvoiement"]["verdict"], "FAIL")  # le détail déterministe reste visible
        s = data["summary"]["splits"]["dev"]
        self.assertEqual((s["attempted"], s["scored"], s["judge_error"], s["pass"], s["pass_rate"]), (1, 1, 0, 0, 0.0))
        report_path = os.path.join(self.env.results, "t", "report.md")
        self.assertTrue(os.path.exists(report_path))
        with open(report_path, encoding="utf-8") as f:
            report_md = f.read()
        self.assertIn("JUDGE_ERROR (hors taux) : 0", report_md)
        self.assertIn("0/1 = 0 %", report_md)

    def test_judge_error_est_exclu_du_taux_et_des_pires_echecs_quand_d_autres_runs_sont_notes(self):
        self.env.producer_texts = [helpers.GOOD_EMAIL, BAD_EMAIL, BAD_EMAIL]
        original_call = self.env.call

        def call(spec, system, user, timeout_s, events, role):
            # Run 3 (3e appel producteur) : juge invalide ; run 2 : juge valide, donc FAIL noté.
            if role == "judge" and len([c for c in self.env.calls if c[0] == "producer"]) == 3:
                self.env.judge_text = "pas du json"
            return original_call(spec, system, user, timeout_s, events, role)

        self.env.call = call
        rc, out = self.env.run("--runs", "3", "--cases", "FIXTURE-dev-00")
        self.assertEqual(rc, 0, out)
        data = self.env.latest()
        verdicts = sorted((r["status"], r["verdict"]) for r in data["records"])
        # Le run au juge invalide garde son FAIL déterministe (M2) : il ne sort pas du taux.
        self.assertEqual(verdicts, [("ok", "FAIL"), ("ok", "FAIL"), ("ok", "PASS")])
        s = data["summary"]["splits"]["dev"]
        self.assertEqual((s["attempted"], s["scored"], s["pass"], s["judge_error"]), (3, 3, 1, 0))
        self.assertAlmostEqual(s["pass_rate"], 1 / 3, places=4)


class Throttle(unittest.TestCase):
    def setUp(self):
        self.env = Env()
        self.env.add_cases(dev=2)

    def tearDown(self):
        self.env.tmp.cleanup()

    def test_429_long_arrete_proprement_n_est_pas_un_fail_et_reprise_ne_repaye_rien(self):
        # appels : 1 prod, 2 juge (cas 0 run 1) ; 3 prod run 2 -> 429 long
        self.env.fail_on = {3: llm.LLMError("throttle_long", "usage limit (in 49m)", 2940)}
        rc, out = self.env.run("--runs", "2")
        self.assertEqual(rc, 3)
        self.assertIn("INCOMPLET", out + "")
        data = self.env.latest()
        statuses = sorted((r["case_id"], r["run"], r["status"]) for r in data["records"])
        self.assertEqual(statuses[0][2], "ok")
        self.assertEqual(statuses[1][2], "errored")
        s = data["summary"]["splits"]["dev"]
        self.assertEqual((s["scored"], s["errored"], s["pass"]), (1, 1, 1))
        self.assertEqual(s["pass_rate"], 1.0)  # 429 hors taux : pas compté comme FAIL
        n_before = len(self.env.calls)
        # reprise : plus de panne
        self.env.fail_on = {}
        rc, out = self.env.run("--runs", "2", "--resume")
        self.assertEqual(rc, 0, out)
        new_calls = len(self.env.calls) - n_before
        self.assertEqual(new_calls, 3 * 2)  # 3 runs restants × (producteur + juge) ; le run déjà noté n'est pas refait
        data = self.env.latest()
        self.assertEqual(len(data["records"]), 4)
        self.assertTrue(all(r["status"] == "ok" for r in data["records"]))

    def test_429_pendant_le_juge_conserve_la_sortie_du_producteur(self):
        self.env.fail_on = {2: llm.LLMError("throttle_long", "limit", 3000)}
        rc, _ = self.env.run("--runs", "1", "--limit", "1")
        self.assertEqual(rc, 3)
        path = os.path.join(self.env.runs, "t", "FIXTURE-dev-00__1.json")
        with open(path, encoding="utf-8") as f:
            rec = json.load(f)
        self.assertEqual((rec["status"], rec["stage"]), ("errored", "judge"))
        self.assertTrue(rec["output"])
        self.env.fail_on = {}
        before = len([c for c in self.env.calls if c[0] == "producer"])
        rc, _ = self.env.run("--runs", "1", "--limit", "1", "--resume")
        self.assertEqual(rc, 0)
        self.assertEqual(len([c for c in self.env.calls if c[0] == "producer"]), before)  # producteur non repayé

    def test_throttles_courts_listes_dans_le_rapport(self):
        def call(spec, system, user, timeout_s, events, role):
            if not self.calls_seen:
                self.calls_seen.append(1)
                events.append({"role": role, "attempt": 1, "wait_s": 21, "announced": True, "message": "usage limit"})
            return Env.call(self.env, spec, system, user, timeout_s, events, role)

        self.calls_seen = []
        self.env.call = call
        rc, out = self.env.run("--runs", "1", "--limit", "1")
        self.assertEqual(rc, 0)
        self.assertIn("attente totale **21 s**", out)

    def test_auth_expiree_code_4(self):
        self.env.fail_on = {1: llm.LLMError("auth", "OAuth session expired")}
        rc, out = self.env.run("--runs", "1")
        self.assertEqual(rc, 4)

    def test_erreurs_consecutives_arretent_le_run(self):
        self.env.fail_on = {i: llm.LLMError("failed", "boom") for i in range(1, 20)}
        rc, _ = self.env.run("--runs", "2", "--max-consecutive-errors", "2")
        self.assertEqual(rc, 3)
        self.assertEqual(len(self.env.calls), 2)

    def test_plafond_de_cout(self):
        self.env.add_cases(dev=3)
        rc, out = self.env.run("--runs", "1", "--max-cost-eur", "0.0000001", "--producer-backend", "hermes",
                               "--producer", "gpt-6.1-terra", "--judge", "gpt-6.2-sol")
        self.assertEqual(rc, 3)
        self.assertIn("plafond", out + "")
        self.assertLess(len(self.env.latest()["records"]), 3)


class Models(unittest.TestCase):
    def setUp(self):
        self.env = Env()
        self.env.add_cases(dev=1)

    def tearDown(self):
        self.env.tmp.cleanup()

    def test_juge_identique_au_producteur_refuse_sans_aucun_appel(self):
        rc, _ = self.env.run("--runs", "1", "--producer-backend", "hermes", "--producer", "gpt-6.2-sol", "--judge", "gpt-6.2-sol")
        self.assertEqual(rc, 2)
        self.assertEqual(self.env.calls, [])

    def test_provider_facture_refuse(self):
        rc, _ = self.env.run("--runs", "1", "--producer-backend", "hermes", "--provider", "anthropic")
        self.assertEqual(rc, 2)
        self.assertEqual(self.env.calls, [])

    def test_auto_bascule_sur_codex_si_claude_expire_et_signale_le_mode_degrade(self):
        argv = self.env.argv("--runs", "1")
        argv[argv.index("--producer-backend") + 1] = "auto"
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            rc = run.main(argv, probe=lambda s: (False, "auth: OAuth session expired"), call=self.env.call, sleep=lambda s: None)
        self.assertEqual(rc, 0, out.getvalue())
        meta = self.env.latest()["meta"]
        self.assertEqual((meta["producer"]["backend"], meta["producer"]["model"]), ("hermes", "gpt-6.1-terra"))
        self.assertEqual(meta["judge"]["model"], "gpt-6.2-sol")
        self.assertIn("Claude indisponible", meta["degraded"])
        self.assertIn("même famille", meta["degraded"])
        self.assertIn("Mode dégradé", out.getvalue())

    def test_auto_garde_claude_quand_la_session_est_valide(self):
        argv = self.env.argv("--runs", "1")
        argv[argv.index("--producer-backend") + 1] = "auto"
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            rc = run.main(argv, probe=lambda s: (True, "ok"), call=self.env.call, sleep=lambda s: None)
        self.assertEqual(rc, 0)
        meta = self.env.latest()["meta"]
        self.assertEqual((meta["producer"]["backend"], meta["judge"]["backend"]), ("claude", "hermes"))
        self.assertIsNone(meta["degraded"])

    def test_flags_producer_judge_provider_changent_les_modeles_sans_toucher_au_code(self):
        self.env.run("--runs", "1", "--producer", "claude-sonnet-5-5", "--judge", "gpt-6.1-terra")
        meta = self.env.latest()["meta"]
        self.assertEqual((meta["producer"]["model"], meta["judge"]["model"]), ("claude-sonnet-5-5", "gpt-6.1-terra"))


class ResumeSafety(unittest.TestCase):
    def setUp(self):
        self.env = Env()
        self.env.add_cases(dev=1)

    def tearDown(self):
        self.env.tmp.cleanup()

    def test_relancer_sans_resume_sur_un_dossier_existant_est_refuse(self):
        self.assertEqual(self.env.run("--runs", "1")[0], 0)
        self.assertEqual(self.env.run("--runs", "1")[0], 2)

    def test_reprise_refusee_si_le_prompt_a_change(self):
        self.env.run("--runs", "1")
        with open(self.env.prompt, "w", encoding="utf-8") as f:
            f.write(PROMPT + " Variante.")
        self.assertEqual(self.env.run("--runs", "1", "--resume")[0], 2)

    def test_reprise_sans_rien_a_faire_n_appelle_aucun_modele(self):
        self.env.run("--runs", "2")
        n = len(self.env.calls)
        self.assertEqual(self.env.run("--runs", "2", "--resume")[0], 0)
        self.assertEqual(len(self.env.calls), n)

    def test_anti_fuite_indisponible_bloque_avant_tout_appel(self):
        from unittest.mock import patch
        self.env.add_cases(dev=1)
        argv = [a for a in self.env.argv("--runs", "1") if a != "--skip-leak-check"]
        with patch.object(run.check_leak, "check", side_effect=ValueError("cas held-out invalide")):
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                rc = run.main(argv, probe=lambda s: (True, "ok"), call=self.env.call)
        self.assertEqual(rc, 2)
        self.assertEqual(self.env.calls, [])

    def test_fuite_heldout_bloque_avant_tout_appel(self):
        self.env.add_cases(dev=1, heldout=0)
        held = dict(copy.deepcopy(helpers.fixture("FIXTURE_email.json")), id="c98-secret", split="heldout",
                    brief="FIXTURE : annoncer au client la fermeture exceptionnelle du restaurant pour travaux le mois prochain")
        helpers.write_case_dir(self.env.cases, heldout=[held])
        with open(self.env.prompt, "w", encoding="utf-8") as f:
            f.write("Exemple : annoncer au client la fermeture exceptionnelle du restaurant pour travaux le mois prochain")
        argv = [a for a in self.env.argv("--runs", "1") if a != "--skip-leak-check"]
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            rc = run.main(argv, probe=lambda s: (True, "ok"), call=self.env.call, sleep=lambda s: None)
        self.assertEqual(rc, 1)
        self.assertEqual(self.env.calls, [])


class Billing(unittest.TestCase):
    def test_openrouter_cost_uses_usage_and_not_mixed_backend_estimate(self):
        payload = {"model": "openai/gpt-5-mini", "choices": [{"message": {"content": "ok"}}],
                   "usage": {"prompt_tokens": 30, "completion_tokens": 50, "cost": 0.00123}}
        from unittest.mock import patch
        with patch.object(llm, "openrouter_key", return_value="ignored"), patch.object(
            llm, "_http_post_json", return_value=(200, json.dumps(payload), {})
        ) as post:
            response = llm.call_openrouter(llm.ModelSpec("openrouter", "openai/gpt-5-mini", None), "system", "user", 10)
        self.assertNotIn("tools", post.call_args.args[1])
        record = {"producer": {"backend": "hermes", "cost_usd": 0.2},
                  "judge_calls": [dict(response, cost_usd=0.1)]}
        self.assertEqual(run.report.rec_cost(record, billed=True), 0.00123)
        del record["judge_calls"][0]["billed_usd"]
        self.assertIsNone(run.report.rec_cost(record, billed=True))


class Compare(unittest.TestCase):
    def make(self, env, label, texts):
        env.producer_texts = texts
        env.run("--runs", "3", label=label)
        return env.latest(label)

    def test_difference_dans_le_bruit_et_listes_de_cas(self):
        env = Env()
        try:
            env.add_cases(dev=2)
            # A : cas 0 instable (flip), cas 1 toujours bon. B : identique -> delta nul
            a = self.make(env, "a", [helpers.GOOD_EMAIL, BAD_EMAIL, helpers.GOOD_EMAIL])
            env2 = env
            b = self.make(env2, "b", [helpers.GOOD_EMAIL])
            md = compare.compare(a, b, helpers.rubric())
            self.assertIn("pass rate global", md.lower())
            self.assertIn("Cas FAIL → PASS", md)
            self.assertIn("Cas PASS → FAIL", md)
            self.assertIn("critères obligatoires en baisse", md.lower())
            self.assertIn("Flips observés", md)
        finally:
            env.tmp.cleanup()

    def test_mention_bruit_quand_delta_inferieur_aux_flips(self):
        rubric = helpers.rubric()

        def res(label, pass_rate, flips, sha):
            crit = {c["id"]: {"pass": 3, "fail": 0, "judge_error": 0} for c in rubric["criteria"]}
            return {
                "meta": {"label": label, "prompt_name": "p.md", "prompt_sha256": sha * 64, "producer": {"model": "x"}, "judge": {"model": "y"}, "rubric_sha256": "r"},
                "summary": {"splits": {"dev": {"pass_rate": pass_rate, "scored": 10, "cases": 10, "flips": flips, "criteria": crit}},
                            "totals": {"latency_mean_s": 1}, "throttles": [], "wait_total_s": 0},
                "records": [],
            }

        noisy = compare.compare(res("a", 0.6, 3, "a"), res("b", 0.7, 2, "b"), rubric)
        self.assertIn("différence dans le bruit", noisy)  # |+10 pts| <= 3/10
        clear = compare.compare(res("a", 0.5, 1, "a"), res("b", 0.9, 1, "b"), rubric)
        self.assertNotIn("différence dans le bruit", clear)
        self.assertIn("au-dessus du bruit", clear)

    def test_compare_distingue_abonnement_et_facturation_openrouter(self):
        env = Env()
        try:
            env.add_cases(dev=1)
            a = self.make(env, "a", [helpers.GOOD_EMAIL])
            b = copy.deepcopy(a)
            b["meta"]["judge"]["backend"] = "openrouter"
            b["summary"]["totals"]["cost_usd_billed"] = 0.00123
            md = compare.compare(a, b, helpers.rubric())
            self.assertIn("coût facturé : 0 € → 0.00123000 $", md)
        finally:
            env.tmp.cleanup()


if __name__ == "__main__":
    unittest.main()
