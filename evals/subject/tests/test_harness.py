import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SUBJECT_DIR = ROOT / "evals" / "subject"
sys.path.insert(0, str(SUBJECT_DIR))

import run as subject_run


def complete_dev_report(fingerprint="same-config", **overrides):
    """Rapport dev minimal conforme aux garde-fous held-out (3 runs × 15 cas)."""
    report = {
        "mode": "live",
        "split": "dev",
        "runs": 3,
        "campaign_complete": True,
        "config_fingerprint": fingerprint,
        "inventory": {"applicable": 15},
        "analysis": {"signal_sufficient": True, "expected_pairs": 45},
    }
    report.update(overrides)
    return report


class ReferenceSubjectTests(unittest.TestCase):
    def test_extracts_only_the_first_subject_prefix(self):
        fixture = {
            "canal": "email",
            "reference": "Objet : L'équipe vous attend\nPréheader : ignoré\nCorps ignoré",
        }
        self.assertEqual(subject_run.extract_code_subject(fixture), "L'équipe vous attend")

    def test_email_without_first_line_subject_is_an_explicit_error(self):
        fixture = {"canal": "email", "reference": "Préheader : absent\nCorps"}
        with self.assertRaisesRegex(subject_run.FixtureError, "Objet"):
            subject_run.extract_code_subject(fixture)

    def test_requires_exact_prefix_and_does_not_trim_subject(self):
        fixture = {"canal": "email", "reference": "Objet :  Sujet  \nCorps"}
        self.assertEqual(subject_run.extract_code_subject(fixture), " Sujet  ")


class SubjectFormatTests(unittest.TestCase):
    def test_allows_french_apostrophes_and_a_subject_at_the_70_character_limit(self):
        text = "L'équipe vous attend demain au restaurant pour votre réservation confirmée"
        text = text[:70]
        self.assertEqual(len(text), 70)
        self.assertEqual(subject_run.check_format(text)["status"], "PASS")

    def test_rejects_empty_multiline_prefix_quotes_and_more_than_70_characters(self):
        invalid = ["", " \n", "Objet : Votre réservation", "« À bientôt »", "Première\nDeuxième", "x" * 71]
        for text in invalid:
            with self.subTest(text_kind=len(text)):
                self.assertEqual(subject_run.check_format(text)["status"], "FAIL")

    def test_keeps_the_raw_subject_unmodified(self):
        raw = "  Sujet sans réécriture  "
        self.assertEqual(subject_run.check_format(raw)["raw"], raw)


class SanitizationTests(unittest.TestCase):
    PLACEHOLDER_PHONE = "+33" + "6" + "0" * 8  # 06 00 00 00 00 : aucun numéro réel

    def test_masks_contacts_links_and_sensitive_identifiers_but_keeps_facts(self):
        brief, data = subject_run.sanitize_brief_data(
            "Rappeler l'échéance au contact exemple@fixture.invalid.",
            {
                "variables": {
                    "telephone_restaurant": self.PLACEHOLDER_PHONE,
                    "code_court": "fixture-code-only",
                    "lien_bouton": "https://example.invalid/path?token=fixture-only",
                    "date": "2026-12-10",
                    "montant": "150 €",
                }
            },
        )
        combined = json.dumps({"brief": brief, "data": data}, ensure_ascii=False)
        self.assertNotIn("example@fixture.invalid", combined)
        self.assertNotIn(self.PLACEHOLDER_PHONE, combined)
        self.assertNotIn("fixture-code-only", combined)
        self.assertNotIn("https://", combined)
        self.assertIn("2026-12-10", combined)
        self.assertIn("150 €", combined)
        self.assertIn("[coordonnée masquée]", subject_run._redact_text("appelez le " + self.PLACEHOLDER_PHONE))

    def test_real_dev_fixtures_are_sanitized_before_either_arm(self):
        case = next(case for case in subject_run.load_corpus("dev") if case.case_id.startswith("c08-"))
        _, data = subject_run.sanitize_brief_data(case.brief, case.data)
        variables = data["variables"]
        self.assertEqual(variables["numero_suppernote_e164"], "[coordonnée masquée]")
        self.assertEqual(variables["lien_bouton"], "[lien fourni]")


class DeterministicCriterionTests(unittest.TestCase):
    def test_numeric_fidelity_accepts_explicit_date_and_amount_normalizations(self):
        result = subject_run.check_numeric_fidelity(
            "Échéance le 10/12/2026 : 1 000 € et 3 jours",
            {"date": "2026-12-10", "montant": "1 000,00 €", "jours": 3},
        )
        self.assertEqual(result["status"], "PASS")

    def test_numeric_fidelity_rejects_recombined_dates_and_uses_data_not_brief(self):
        data = {"date": "2026-12-10", "year": 2027}
        self.assertEqual(
            subject_run.check_numeric_fidelity("Rendez-vous le 10/12/2027", data)["status"],
            "FAIL",
        )
        self.assertEqual(
            subject_run.check_numeric_fidelity(
                "Une offre de 999 €", {"date": "2026-12-10"}
            )["status"],
            "FAIL",
        )

    def test_risky_claim_check_is_lexical_and_uses_only_data_values(self):
        rubric = json.loads((ROOT / "evals" / "content" / "rubric.json").read_text(encoding="utf-8"))
        risky = rubric["risky_claim_words"]
        self.assertEqual(
            subject_run.check_risky_claims("Accès garanti", {"claim": "Accès garanti"}, risky)["status"],
            "PASS",
        )
        self.assertEqual(
            subject_run.check_risky_claims("Accès garanti", {}, risky)["status"],
            "FAIL",
        )

    def test_inventory_counts_only_email_as_applicable_and_never_treats_sms_as_fail(self):
        dev = subject_run.load_corpus("dev")
        heldout = subject_run.load_corpus("heldout")
        self.assertEqual((len(dev), sum(case.applicable for case in dev)), (20, 15))
        self.assertEqual((len(heldout), sum(case.applicable for case in heldout)), (5, 3))
        self.assertTrue(all(case.applicable is False for case in dev if case.canal == "sms"))


class JudgeAndLeakGuardTests(unittest.TestCase):
    def test_judge_payload_is_blinded_and_contains_only_subject_shared_context_and_s4_s5(self):
        user = subject_run.build_judge_user(
            "Objet test", "Brief commun", {"variables": {"date": "2026-12-10"}}
        )
        payload = json.loads(user)
        self.assertEqual(set(payload), {"subject", "brief", "data", "criteria"})
        self.assertEqual(set(payload["criteria"]), {"S4_information_utile", "S5_ton"})
        for forbidden in ("reference", "case_id", "split", "arm", "pass", "competitor"):
            self.assertNotIn(forbidden, user.casefold())

    def test_judge_parser_accepts_only_strict_json_pass_fail_with_short_justifications(self):
        good = json.dumps(
            {
                "S4_information_utile": {"verdict": "PASS", "justification": "Le service est nommé."},
                "S5_ton": {"verdict": "FAIL", "justification": "La formule est trop emphatique."},
            }
        )
        parsed = subject_run.parse_judge_response(good)
        self.assertEqual(parsed["S4_information_utile"]["status"], "PASS")
        self.assertEqual(parsed["S5_ton"]["status"], "FAIL")
        for invalid in ("```json\\n" + good + "\\n```", good + " commentaire"):
            with self.subTest(response_kind=len(invalid)):
                with self.assertRaises(subject_run.JudgeError):
                    subject_run.parse_judge_response(invalid)

    def test_leak_check_blocks_a_short_heldout_subject_in_full(self):
        heldout = [subject_run.Fixture("heldout-x", "heldout", "email", "brief", {}, "À bientôt")]
        with self.assertRaises(subject_run.LeakError):
            subject_run.check_no_leak(heldout, {"prompt": "Consigne générique : À bientôt !"})


class GuardTests(unittest.TestCase):
    def test_budget_accounts_observed_or_potential_cost_and_stops_before_next_call(self):
        budget = subject_run.BudgetGuard(0.05)
        reservation = budget.preflight_call("x" * 100, max_output_tokens=32)
        budget.record_call(reservation, observed_usd=0.02)
        self.assertGreaterEqual(budget.committed_eur, 0.02)
        with self.assertRaises(subject_run.BudgetError):
            budget.preflight_call("x" * 100, max_output_tokens=32)

    def test_budget_cap_cannot_be_raised_above_one_euro(self):
        with self.assertRaises(subject_run.BudgetError):
            subject_run.BudgetGuard(1.01)

    def test_heldout_requires_explicit_opt_in_matching_complete_dev_signal(self):
        report = complete_dev_report()
        with self.assertRaises(subject_run.HeldoutBlocked):
            subject_run.authorize_heldout(report, "same-config", allow_heldout=False)
        self.assertTrue(
            subject_run.authorize_heldout(report, "same-config", allow_heldout=True)
        )
        report["analysis"]["signal_sufficient"] = False
        with self.assertRaises(subject_run.HeldoutBlocked):
            subject_run.authorize_heldout(report, "same-config", allow_heldout=True)

    def test_heldout_is_blocked_by_a_one_run_or_short_dev_report(self):
        one_run = complete_dev_report(
            runs=1, analysis={"signal_sufficient": True, "expected_pairs": 15}
        )
        with self.assertRaisesRegex(subject_run.HeldoutBlocked, "3 répétitions"):
            subject_run.authorize_heldout(one_run, "same-config", allow_heldout=True)
        short = complete_dev_report(
            analysis={"signal_sufficient": True, "expected_pairs": 15}
        )
        with self.assertRaisesRegex(subject_run.HeldoutBlocked, "paires"):
            subject_run.authorize_heldout(short, "same-config", allow_heldout=True)
        missing_runs = complete_dev_report()
        del missing_runs["runs"]
        with self.assertRaises(subject_run.HeldoutBlocked):
            subject_run.authorize_heldout(missing_runs, "same-config", allow_heldout=True)


class OfflineIntegrationTests(unittest.TestCase):
    """The controlled adapter below is synthetic test-only, never a measurement."""

    class ControlledAdapter:
        def __init__(self):
            self.generations = []
            self.judgements = []

        def generate(self, system, user):
            self.generations.append((system, user))
            return {"text": "Le service de votre restaurant évolue", "billed_usd": None}

        def judge(self, system, user):
            self.judgements.append((system, user))
            return {
                "text": json.dumps(
                    {
                        "S4_information_utile": {
                            "verdict": "PASS",
                            "justification": "Réponse synthétique du test hors réseau.",
                        },
                        "S5_ton": {
                            "verdict": "PASS",
                            "justification": "Réponse synthétique du test hors réseau.",
                        },
                    }
                ),
                "billed_usd": None,
            }

    def test_three_offline_judge_runs_make_45_pairs_and_never_consult_sms(self):
        adapter = self.ControlledAdapter()
        report = subject_run.execute_campaign(
            "dev", adapter, judge=adapter, mode="offline_test_only", max_cost_eur=1.0
        )
        self.assertEqual(report["mode"], "offline_test_only")
        self.assertEqual(len(report["results"]["pairs"]), 45)
        self.assertEqual(len(adapter.generations), 15)
        self.assertEqual(len(adapter.judgements), 90)
        self.assertTrue(all(pair["complete"] for pair in report["results"]["pairs"]))
        self.assertEqual(report["inventory"]["non_applicable"], 5)
        self.assertEqual(report["runs"], 3)
        self.assertTrue(report["campaign_complete"])
        self.assertIsNone(report["abort"])
        self.assertEqual(report["results"]["judge_errors_total"], 0)

    def test_judge_calls_share_the_same_sanitized_context_and_have_no_arm_metadata(self):
        adapter = self.ControlledAdapter()
        subject_run.execute_campaign(
            "dev", adapter, judge=adapter, mode="offline_test_only", max_cost_eur=1.0
        )
        grouped = {}
        for _system, user in adapter.judgements:
            payload = json.loads(user)
            self.assertEqual(set(payload), {"subject", "brief", "data", "criteria"})
            key = json.dumps(
                {"brief": payload["brief"], "data": payload["data"]},
                ensure_ascii=False,
                sort_keys=True,
            )
            grouped.setdefault(key, []).append(payload["subject"])
        self.assertEqual(len(grouped), 15)
        self.assertTrue(all(len(subjects) == 6 for subjects in grouped.values()))
        self.assertTrue(all("https://" not in key for key in grouped))


class SeparateProducerJudgeTests(unittest.TestCase):
    """B10 : la campagne reçoit un producteur et un juge distincts, jamais confondus."""

    class Producer:
        billable = False
        max_output_tokens = 32

        def __init__(self):
            self.generations = []

        def generate(self, system, user):
            self.generations.append((system, user))
            return {"text": "Le service de votre restaurant évolue", "billed_usd": None}

    class Judge:
        model = "stub-judge-model"

        def __init__(self):
            self.judgements = []

        def judge(self, system, user):
            self.judgements.append((system, user))
            return {
                "text": json.dumps(
                    {
                        "S4_information_utile": {"verdict": "PASS", "justification": "Détail fourni."},
                        "S5_ton": {"verdict": "PASS", "justification": "Ton neutre."},
                    }
                ),
                "billed_usd": None,
            }

    def test_two_distinct_objects_make_45_pairs_and_never_cross_roles(self):
        producer, judge = self.Producer(), self.Judge()
        self.assertFalse(hasattr(producer, "judge"))
        self.assertFalse(hasattr(judge, "generate"))
        report = subject_run.execute_campaign(
            "dev", producer, judge=judge, mode="offline_test_only", runs=3
        )
        self.assertEqual(len(producer.generations), 15)
        self.assertEqual(len(judge.judgements), 90)
        self.assertEqual(len(report["results"]["pairs"]), 45)
        self.assertTrue(all(pair["complete"] for pair in report["results"]["pairs"]))
        self.assertTrue(report["campaign_complete"])
        self.assertEqual(report["results"]["judge_errors_total"], 0)
        self.assertEqual(report["judge"], "stub-judge-model")
        self.assertEqual(report["inventory"]["non_applicable_by_canal"]["sms"], 5)
        self.assertEqual(report["exclusions"]["canal_sms"], 5)
        email_cases = {case.case_id for case in subject_run.load_corpus("dev") if case.applicable}
        self.assertEqual({pair["case_id"] for pair in report["results"]["pairs"]}, email_cases)

    def test_a_missing_judge_is_a_configuration_error_before_any_call(self):
        producer = self.Producer()
        with self.assertRaises(subject_run.AdapterError) as caught:
            subject_run.execute_campaign("dev", producer, judge=object(), mode="offline_test_only")
        self.assertEqual(caught.exception.kind, "config")
        self.assertEqual(producer.generations, [])

    def test_the_judge_cannot_be_omitted(self):
        producer = self.Producer()
        # Appel volontairement incomplet : le contrat exige ``judge=``, aucun repli.
        campaign = getattr(subject_run, "execute_campaign")
        with self.assertRaises(TypeError):
            campaign("dev", producer, mode="offline_test_only", runs=1)
        self.assertEqual(producer.generations, [])


class ReportAnalysisTests(unittest.TestCase):
    def test_cluster_bootstrap_is_reproducible_and_reports_run_deltas_and_flips(self):
        pairs = []
        for case_index in range(10):
            for replicate in (1, 2, 3):
                code_pass = case_index < 4
                model_pass = case_index < 7
                pairs.append(
                    {
                        "case_id": "case-%02d" % case_index,
                        "replicate": replicate,
                        "arms": {
                            "ref-code": {"global": "PASS" if code_pass else "FAIL"},
                            "genere": {"global": "PASS" if model_pass else "FAIL"},
                        },
                        "complete": True,
                    }
                )
        first = subject_run.analyze_pairs(pairs, expected_pairs=30)
        second = subject_run.analyze_pairs(pairs, expected_pairs=30)
        self.assertEqual(first, second)
        self.assertEqual(len(first["run_deltas_points"]), 3)
        self.assertEqual(first["flips"]["code_pass_model_fail"], 0)
        self.assertEqual(first["flips"]["model_pass_code_fail"], 9)


class CampaignGuardTests(unittest.TestCase):
    class FlakyProducer:
        billable = False

        def __init__(self):
            self.calls = 0

        def generate(self, system, user):
            self.calls += 1
            if self.calls == 1:
                raise subject_run.AdapterError("empty", "réponse vide")
            return {"text": "Votre réservation est confirmée", "billed_usd": None}

        def judge(self, system, user):
            return self._ok()

        @staticmethod
        def _ok():
            return {
                "text": json.dumps(
                    {
                        "S4_information_utile": {"verdict": "PASS", "justification": "Détail fourni."},
                        "S5_ton": {"verdict": "PASS", "justification": "Ton neutre."},
                    }
                ),
                "billed_usd": None,
            }

    def test_a_producer_error_is_never_a_quality_fail(self):
        adapter = self.FlakyProducer()
        report = subject_run.execute_campaign(
            "dev", adapter, judge=adapter, mode="offline_test_only", runs=3
        )
        self.assertEqual(len(report["results"]["pairs"]), 45)
        self.assertEqual(report["analysis"]["complete_pairs"], 42)
        self.assertEqual(report["analysis"]["verdict"], "insufficient_data")
        self.assertEqual(len(report["results"]["errors"]), 1)
        broken = [pair for pair in report["results"]["pairs"] if not pair["complete"]]
        self.assertEqual(len(broken), 3)
        for pair in broken:
            self.assertIsNone(pair["arms"]["genere"]["global"])
            self.assertNotEqual(pair["arms"]["genere"]["global"], "FAIL")
        self.assertEqual(report["inventory"]["non_applicable"], 5)

    def test_three_consecutive_producer_errors_stop_the_campaign_with_a_partial_report(self):
        class AlwaysFailing(self.FlakyProducer):
            def generate(self, system, user):
                raise subject_run.AdapterError("provider", "panne fournisseur")

        adapter = AlwaysFailing()
        report = subject_run.execute_campaign(
            "dev", adapter, judge=adapter, mode="offline_test_only", runs=3
        )
        self.assertEqual(report["abort"]["kind"], "provider")
        self.assertEqual(report["abort"]["exit_code"], 3)
        self.assertEqual(subject_run.report_exit_code(report), 3)
        self.assertFalse(report["campaign_complete"])
        self.assertEqual(len(report["results"]["errors"]), 3)
        self.assertEqual(len(report["results"]["pairs"]), 9)
        self.assertEqual(report["analysis"]["complete_pairs"], 0)
        self.assertIn("**non — rapport partiel**", subject_run.render_report_md(report))

    def test_heldout_refuses_a_subject_already_present_in_dev(self):
        adapter = OfflineIntegrationTests.ControlledAdapter()
        report = complete_dev_report("same")
        with self.assertRaisesRegex(subject_run.LeakError, "c03.*c04"):
            subject_run.execute_campaign(
                "heldout",
                adapter,
                judge=adapter,
                mode="offline_test_only",
                allow_heldout=True,
                dev_report=report,
                config_fingerprint="same",
            )
        self.assertEqual(adapter.generations, [])

    def test_generation_prompt_contains_no_reference_subject(self):
        prompt = subject_run.PROMPT_PATH.read_text(encoding="utf-8")
        normalized_prompt = "".join(
            char
            for char in subject_run._unaccent(prompt)
            if char.isalnum()
        )
        for split in ("dev", "heldout"):
            for case in subject_run.load_corpus(split):
                if case.applicable and case.code_subject:
                    normalized_subject = "".join(
                        char
                        for char in subject_run._unaccent(case.code_subject)
                        if char.isalnum()
                    )
                    self.assertNotIn(normalized_subject, normalized_prompt, case.case_id)

    def test_cli_inventory_reports_the_expected_denominators(self):
        import contextlib
        import io

        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = subject_run.main(["--inventory"])
        self.assertEqual(code, 0)
        self.assertIn("dev=15 applicables/5 non applicables", buffer.getvalue())


class JudgeErrorGuardTests(unittest.TestCase):
    """B1 : un JUDGE_ERROR n'est jamais un PASS/FAIL et sort des dénominateurs."""

    class BadJsonJudge:
        billable = False
        max_output_tokens = 0

        def __init__(self, error_factory=None):
            self.error_factory = error_factory
            self.judge_calls = 0

        def generate(self, system, user):
            return {"text": "Sujet genere", "billed_usd": None}

        def judge(self, system, user):
            self.judge_calls += 1
            if self.error_factory is not None:
                raise self.error_factory()
            return {"text": "pas du json", "billable_usd": None, "billed_usd": None}

    def test_invalid_judge_json_keeps_judge_error_and_never_produces_pass_or_fail(self):
        adapter = self.BadJsonJudge()
        report = subject_run.execute_campaign(
            "dev", adapter, judge=adapter, mode="offline_test_only", runs=3
        )
        self.assertEqual(report["analysis"]["complete_pairs"], 0)
        self.assertEqual(report["analysis"]["verdict"], "insufficient_data")
        self.assertFalse(report["campaign_complete"])
        self.assertGreater(report["results"]["judge_errors_total"], 0)
        self.assertEqual(report["results"]["errors_total"], 0)
        for pair in report["results"]["pairs"]:
            for arm in pair["arms"].values():
                self.assertNotIn(arm.get("global"), ("PASS", "FAIL"))
        self.assertEqual(report["abort"]["kind"], "judge")
        self.assertEqual(subject_run.report_exit_code(report), 3)
        self.assertLess(len(report["results"]["pairs"]), 45)

    def test_each_judge_error_is_listed_with_a_redacted_message(self):
        adapter = self.BadJsonJudge()
        report = subject_run.execute_campaign(
            "dev", adapter, judge=adapter, mode="offline_test_only"
        )
        first = report["results"]["judge_errors"][0]
        self.assertEqual(set(first), {"case_id", "replicate", "arm", "kind", "message"})
        self.assertEqual(first["kind"], "judge_parse")
        self.assertTrue(first["message"])

    def test_auth_and_fallback_judge_errors_stop_the_campaign_immediately(self):
        for kind in ("auth", "fallback"):
            with self.subTest(kind=kind):
                adapter = self.BadJsonJudge(lambda kind=kind: subject_run.AdapterError(kind, "HTTP 401"))
                report = subject_run.execute_campaign(
                    "dev", adapter, judge=adapter, mode="offline_test_only", runs=3
                )
                self.assertEqual(report["results"]["pairs"], [])
                self.assertEqual(report["abort"]["kind"], kind)
                self.assertEqual(report["abort"]["exit_code"], 4)
                self.assertEqual(subject_run.report_exit_code(report), 4)
                self.assertEqual(report["analysis"]["verdict"], "insufficient_data")
                self.assertEqual(adapter.judge_calls, 1)

    def test_global_requires_all_five_criteria(self):
        self.assertIsNone(subject_run._global(None))
        partial = {name: "PASS" for name in subject_run.CRITERIA_IDS[:3]}
        self.assertIsNone(subject_run._global(partial))
        complete = {name: "PASS" for name in subject_run.CRITERIA_IDS}
        self.assertEqual(subject_run._global(complete), "PASS")
        complete["S5_ton"] = "FAIL"
        self.assertEqual(subject_run._global(complete), "FAIL")


class CriteriaReportTests(unittest.TestCase):
    """B2 : le rapport agrège chaque critère, pas seulement le taux global."""

    def test_report_aggregates_each_criterion_from_pair_details(self):
        adapter = OfflineIntegrationTests.ControlledAdapter()
        report = subject_run.execute_campaign(
            "dev",
            adapter,
            judge=adapter,
            mode="offline_test_only",
            runs=3,
        )
        rates = report["analysis"]["criteria_pass_rate"]
        self.assertEqual(set(rates), {"ref-code", "genere"})
        for arm in ("ref-code", "genere"):
            self.assertEqual(set(rates[arm]), set(subject_run.CRITERIA_IDS) | {"global"})
        self.assertEqual(rates["ref-code"]["S3_aucune_promesse"]["pass"], 42)
        self.assertEqual(rates["ref-code"]["S3_aucune_promesse"]["total"], 45)
        self.assertEqual(rates["ref-code"]["S1_format"]["pass"], 45)
        self.assertEqual(rates["genere"]["S3_aucune_promesse"]["pass"], 45)
        self.assertEqual(rates["ref-code"]["global"]["pass"], 42)
        self.assertEqual(rates["genere"]["global"]["total"], 45)
        markdown = subject_run.render_report_md(report)
        for criterion in subject_run.CRITERIA_IDS:
            self.assertIn("`%s`" % criterion, markdown)
        self.assertIn("`global` (5/5 critères)", markdown)

    def test_criteria_totals_ignore_incomplete_pairs(self):
        pairs = [
            {
                "case_id": "case-a",
                "replicate": 1,
                "complete": True,
                "arms": {
                    "ref-code": {"global": "PASS", "criteria": {name: "PASS" for name in subject_run.CRITERIA_IDS}},
                    "genere": {"global": "PASS", "criteria": {name: "PASS" for name in subject_run.CRITERIA_IDS}},
                },
            },
            {
                "case_id": "case-b",
                "replicate": 1,
                "complete": False,
                "arms": {
                    "ref-code": {"global": "JUDGE_ERROR", "criteria": None},
                    "genere": {"global": "PASS", "criteria": {name: "PASS" for name in subject_run.CRITERIA_IDS}},
                },
            },
        ]
        analysis = subject_run.analyze_pairs(pairs, expected_pairs=2, resamples=50)
        self.assertEqual(analysis["complete_pairs"], 1)
        for criterion in subject_run.CRITERIA_IDS:
            self.assertEqual(analysis["criteria_pass_rate"]["ref-code"][criterion]["total"], 1)
            self.assertEqual(analysis["criteria_pass_rate"]["genere"][criterion]["total"], 1)


class MeasurementThresholdTests(unittest.TestCase):
    """B3 : seuil de 10 points, et 9 points ne suffisent pas."""

    @staticmethod
    def _pairs(code_pass_count: int, model_pass_count: int, total: int = 100) -> list[dict]:
        pairs = []
        for index in range(total):
            pairs.append(
                {
                    "case_id": "case-%03d" % index,
                    "replicate": 1,
                    "complete": True,
                    "arms": {
                        "ref-code": {"global": "PASS" if index < code_pass_count else "FAIL"},
                        "genere": {"global": "PASS" if index < model_pass_count else "FAIL"},
                    },
                }
            )
        return pairs

    def test_nine_points_stay_below_the_ten_point_threshold(self):
        analysis = subject_run.analyze_pairs(
            self._pairs(60, 69), expected_pairs=100, resamples=1000
        )
        self.assertEqual(analysis["minimum_measurable_difference_points"], 10)
        self.assertAlmostEqual(analysis["delta_points"], 9.0)
        self.assertFalse(analysis["measurable"])
        self.assertEqual(analysis["verdict"], "no_measurable_difference")
        self.assertFalse(analysis["signal_sufficient"])

    def test_ten_points_with_a_confidence_interval_excluding_zero_is_measurable(self):
        analysis = subject_run.analyze_pairs(
            self._pairs(60, 70), expected_pairs=100, resamples=2000
        )
        self.assertAlmostEqual(analysis["delta_points"], 10.0)
        self.assertTrue(analysis["measurable"])
        self.assertTrue(analysis["ci_excludes_zero"])
        self.assertEqual(analysis["verdict"], "difference_favouring_model")
        self.assertTrue(analysis["signal_sufficient"])


class RunsAndCampaignStateTests(unittest.TestCase):
    """B4/B5 : runs tracés, campagne incomplète jamais annoncée complète."""

    def test_report_traces_runs_and_campaign_state(self):
        adapter = OfflineIntegrationTests.ControlledAdapter()
        report = subject_run.execute_campaign(
            "dev",
            adapter,
            judge=adapter,
            mode="offline_test_only",
            runs=3,
        )
        self.assertEqual(report["runs"], 3)
        self.assertTrue(report["campaign_complete"])
        self.assertIsNone(report["abort"])
        self.assertEqual(subject_run.report_exit_code(report), 0)

    def test_an_incomplete_campaign_is_reported_incomplete(self):
        adapter = CampaignGuardTests.FlakyProducer()
        report = subject_run.execute_campaign(
            "dev", adapter, judge=adapter, mode="offline_test_only", runs=3
        )
        self.assertEqual(report["analysis"]["complete_pairs"], 42)
        self.assertEqual(report["analysis"]["expected_pairs"], 45)
        self.assertFalse(report["campaign_complete"])
        self.assertEqual(subject_run.report_exit_code(report), 3)
        self.assertIn("**non — rapport partiel**", subject_run.render_report_md(report))

    def test_one_run_campaign_is_traced_and_cannot_open_heldout(self):
        adapter = OfflineIntegrationTests.ControlledAdapter()
        report = subject_run.execute_campaign(
            "dev",
            adapter,
            judge=adapter,
            mode="offline_test_only",
            runs=1,
        )
        self.assertEqual(report["runs"], 1)
        self.assertEqual(report["analysis"]["expected_pairs"], 15)
        self.assertTrue(report["campaign_complete"])
        with self.assertRaises(subject_run.HeldoutBlocked):
            subject_run.authorize_heldout(report, "same-config", allow_heldout=True)


class PrivateViewKeyTests(unittest.TestCase):
    """B6 : masquage par jeton de champ, pas par sous-chaîne."""

    PLACEHOLDER_PHONE = "+33" + "6" + "0" * 8

    def test_client_first_name_is_kept_while_contact_identifier_and_link_keys_are_masked(self):
        _, data = subject_run.sanitize_brief_data(
            "",
            {
                "prenom_client": "Alice",
                "email_client": "exemple@fixture.invalid",
                "telephone_restaurant": self.PLACEHOLDER_PHONE,
                "code_court": "fixture-code-only",
                "lien_bouton": "https://example.invalid/path",
                "{{reservationLink}}": "https://example.invalid/autre",
            },
        )
        self.assertEqual(data["prenom_client"], "Alice")
        self.assertEqual(data["email_client"], subject_run.COORD_MARKER)
        self.assertEqual(data["telephone_restaurant"], subject_run.COORD_MARKER)
        self.assertEqual(data["code_court"], subject_run.ID_MARKER)
        self.assertEqual(data["lien_bouton"], subject_run.LINK_MARKER)
        self.assertEqual(data["{{reservationLink}}"], subject_run.LINK_MARKER)

    def test_real_sms_fixture_client_name_is_not_replaced_by_the_link_marker(self):
        case = next(case for case in subject_run.load_corpus("dev") if case.canal == "sms" and case.case_id.startswith("c22-"))
        _, data = subject_run.sanitize_brief_data(case.brief, case.data)
        self.assertIn("prenom_client", data["variables"])
        self.assertNotEqual(data["variables"]["prenom_client"], subject_run.LINK_MARKER)


class ErrorRedactionTests(unittest.TestCase):
    """B7 : aucun message d'erreur fournisseur recopié sans expurgation."""

    LEAKY_MESSAGE = "échec: écrire à exemple@fixture.invalid ou +33600000000, voir https://example.invalid/x"

    class LeakyProducer:
        billable = False
        max_output_tokens = 0

        def generate(self, system, user):
            raise subject_run.AdapterError("provider", ErrorRedactionTests.LEAKY_MESSAGE)

        def judge(self, system, user):
            raise subject_run.AdapterError("provider", ErrorRedactionTests.LEAKY_MESSAGE)

    def test_producer_and_judge_error_messages_are_redacted_in_the_report(self):
        adapter = self.LeakyProducer()
        report = subject_run.execute_campaign(
            "dev", adapter, judge=adapter, mode="offline_test_only", runs=1
        )
        messages = [error["message"] for error in report["results"]["errors"]]
        messages += [error["message"] for error in report["results"]["judge_errors"]]
        self.assertTrue(messages)
        for message in messages:
            self.assertNotIn("exemple@fixture.invalid", message)
            self.assertNotIn("+33600000000", message)
            self.assertNotIn("https://example.invalid", message)
            self.assertIn(subject_run.COORD_MARKER, message)
        self.assertNotIn("exemple@fixture.invalid", report["abort"]["message"])


class PartialReportTests(unittest.TestCase):
    """B8 : arrêt propre, rapport partiel et coût réel déjà engagé."""

    class BillableFailingProducer:
        billable = True
        max_output_tokens = 32

        def __init__(self, kind):
            self.kind = kind

        def generate(self, system, user):
            raise subject_run.AdapterError(self.kind, "arrêt demandé")

        def judge(self, system, user):
            raise subject_run.AdapterError(self.kind, "arrêt demandé")

    def test_auth_stop_returns_a_partial_report_with_budget_snapshot(self):
        adapter = self.BillableFailingProducer("auth")
        report = subject_run.execute_campaign(
            "dev", adapter, judge=adapter, mode="offline_test_only", runs=3
        )
        self.assertEqual(report["abort"]["kind"], "auth")
        self.assertEqual(subject_run.report_exit_code(report), 4)
        self.assertFalse(report["campaign_complete"])
        self.assertIsNotNone(report["cost"]["budget"])
        self.assertEqual(report["cost"]["budget"]["potentially_billable_calls"], 1)
        self.assertGreater(report["cost"]["budget"]["committed_conservative_eur"], 0)

    def test_budget_stop_returns_a_partial_report_instead_of_raising(self):
        adapter = self.BillableFailingProducer("provider")
        report = subject_run.execute_campaign(
            "dev",
            adapter,
            judge=adapter,
            mode="offline_test_only",
            max_cost_eur=0.005,
            runs=3,
        )
        self.assertEqual(report["abort"]["kind"], "budget")
        self.assertEqual(subject_run.report_exit_code(report), 3)
        self.assertEqual(report["results"]["pairs"], [])
        self.assertFalse(report["campaign_complete"])

    def test_an_out_of_range_ceiling_is_a_configuration_error(self):
        adapter = OfflineIntegrationTests.ControlledAdapter()
        with self.assertRaises(subject_run.BudgetError):
            subject_run.execute_campaign(
                "dev",
                adapter,
                judge=adapter,
                mode="offline_test_only",
                max_cost_eur=1.5,
            )


class LeakScanScopeTests(unittest.TestCase):
    """B9 : les rapports écrits ne sont jamais relus comme du matériel envoyable."""

    def test_report_directories_are_excluded_but_other_files_still_leak(self):
        import tempfile

        heldout = subject_run.load_corpus("heldout")
        leaky_subject = next(
            case.code_subject for case in heldout if case.applicable and case.code_subject
        )
        workdir = Path(tempfile.mkdtemp(prefix="subject-leakscan-", dir=SUBJECT_DIR))
        try:
            (workdir / "reports").mkdir()
            (workdir / "reports" / "2026-12-07-heldout.md").write_text(
                "# rapport\n%s\n" % leaky_subject, encoding="utf-8"
            )
            (workdir / "run.py").write_text("rien\n", encoding="utf-8")
            materials = subject_run.static_materials(root=workdir)
            subject_run.check_no_leak(heldout, materials)
            self.assertNotIn("reports/2026-12-07-heldout.md", materials)
            self.assertIn("run.py", materials)

            (workdir / "custom-out").mkdir()
            (workdir / "custom-out" / "rapport.md").write_text(
                "# rapport\n%s\n" % leaky_subject, encoding="utf-8"
            )
            with self.assertRaises(subject_run.LeakError):
                subject_run.check_no_leak(heldout, subject_run.static_materials(root=workdir))
            excluded = subject_run.static_materials(
                root=workdir, exclude_dirs=(workdir / "custom-out",)
            )
            subject_run.check_no_leak(heldout, excluded)
        finally:
            import shutil

            shutil.rmtree(workdir, ignore_errors=True)

    def test_campaign_scan_excludes_the_output_directory(self):
        import tempfile

        workdir = Path(tempfile.mkdtemp(prefix="subject-outdir-", dir=SUBJECT_DIR))
        try:
            out_dir = workdir / "out"
            out_dir.mkdir()
            heldout = subject_run.load_corpus("heldout")
            leaky_subject = next(
                case.code_subject for case in heldout if case.applicable and case.code_subject
            )
            (out_dir / "previous-report.md").write_text(leaky_subject, encoding="utf-8")
            adapter = OfflineIntegrationTests.ControlledAdapter()
            report = subject_run.execute_campaign(
                "dev",
                adapter,
                judge=adapter,
                mode="offline_test_only",
                runs=1,
                exclude_from_leak_scan=(out_dir,),
            )
            self.assertEqual(report["analysis"]["complete_pairs"], 15)
        finally:
            import shutil

            shutil.rmtree(workdir, ignore_errors=True)


class CliCampaignTests(unittest.TestCase):
    """Le CLI trace les runs, écrit le rapport et refuse un plafond hors bornes."""

    def test_cli_rejects_an_out_of_range_ceiling_as_configuration(self):
        import contextlib
        import io

        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            code = subject_run.main(["--measure", "--max-cost-eur", "2"])
        self.assertEqual(code, 2)
        self.assertIn("plafond", stderr.getvalue())

    def test_cli_warns_on_non_three_runs_and_writes_the_report(self):
        import contextlib
        import io
        import shutil
        import tempfile

        out_dir = Path(tempfile.mkdtemp(prefix="subject-cli-", dir=SUBJECT_DIR))
        original = subject_run._build_adapter
        subject_run._build_adapter = (
            lambda role, backend, model: OfflineIntegrationTests.ControlledAdapter()
        )
        stderr, stdout = io.StringIO(), io.StringIO()
        try:
            with contextlib.redirect_stderr(stderr), contextlib.redirect_stdout(stdout):
                code = subject_run.main(
                    ["--measure", "--runs", "1", "--out-dir", str(out_dir), "--label", "cli-test"]
                )
        finally:
            subject_run._build_adapter = original
        try:
            self.assertEqual(code, 0)
            self.assertIn(
                "avertissement : 1 répétition(s) au lieu de 3", stderr.getvalue()
            )
            json_files = sorted(out_dir.glob("cli-test-*.json"))
            self.assertEqual(len(json_files), 1)
            written = json.loads(json_files[0].read_text(encoding="utf-8"))
            self.assertEqual(written["runs"], 1)
            self.assertTrue(written["campaign_complete"])
            self.assertEqual(written["mode"], "live")
            self.assertEqual(len(list(out_dir.glob("cli-test-*.report.md"))), 1)
            self.assertIn("Résultats par critère", stdout.getvalue())
        finally:
            import shutil

            shutil.rmtree(out_dir, ignore_errors=True)

    def test_cli_wires_a_distinct_producer_and_judge_and_writes_both_reports(self):
        import contextlib
        import io
        import tempfile

        out_dir = Path(tempfile.mkdtemp(prefix="subject-cli-b10-", dir=SUBJECT_DIR))
        producer = SeparateProducerJudgeTests.Producer()
        judge = SeparateProducerJudgeTests.Judge()
        built = []
        original = subject_run._build_adapter

        def build(role, backend, model):
            built.append(role)
            return producer if role == "producer" else judge

        subject_run._build_adapter = build
        stdout, stderr = io.StringIO(), io.StringIO()
        try:
            with contextlib.redirect_stderr(stderr), contextlib.redirect_stdout(stdout):
                code = subject_run.main(
                    ["--measure", "--runs", "1", "--out-dir", str(out_dir), "--label", "cli-b10"]
                )
        finally:
            subject_run._build_adapter = original
        try:
            self.assertEqual(code, 0)
            self.assertEqual(built, ["producer", "judge"])
            self.assertEqual(len(producer.generations), 15)
            self.assertEqual(len(judge.judgements), 30)
            self.assertNotIn("AttributeError", stderr.getvalue())
            json_files = sorted(out_dir.glob("cli-b10-*.json"))
            self.assertEqual(len(json_files), 1)
            written = json.loads(json_files[0].read_text(encoding="utf-8"))
            self.assertEqual(written["judge"], "stub-judge-model")
            self.assertTrue(written["campaign_complete"])
            self.assertEqual(written["runs"], 1)
            self.assertEqual(len(list(out_dir.glob("cli-b10-*.report.md"))), 1)
            self.assertIn("Résultats par critère", stdout.getvalue())
        finally:
            import shutil

            shutil.rmtree(out_dir, ignore_errors=True)

    def test_cli_judge_auth_stops_with_code_4_and_writes_a_partial_report(self):
        import contextlib
        import io
        import tempfile

        class AuthJudge(SeparateProducerJudgeTests.Judge):
            def judge(self, system, user):
                raise subject_run.AdapterError("auth", "HTTP 401")

        out_dir = Path(tempfile.mkdtemp(prefix="subject-cli-b10-auth-", dir=SUBJECT_DIR))
        producer, judge = SeparateProducerJudgeTests.Producer(), AuthJudge()
        original = subject_run._build_adapter
        subject_run._build_adapter = (
            lambda role, backend, model: producer if role == "producer" else judge
        )
        stderr = io.StringIO()
        try:
            with contextlib.redirect_stderr(stderr), contextlib.redirect_stdout(io.StringIO()):
                code = subject_run.main(
                    ["--measure", "--runs", "1", "--out-dir", str(out_dir), "--label", "cli-b10-auth"]
                )
        finally:
            subject_run._build_adapter = original
        try:
            self.assertEqual(code, 4)
            self.assertIn("campagne arrêtée (auth)", stderr.getvalue())
            json_files = sorted(out_dir.glob("cli-b10-auth-*.json"))
            self.assertEqual(len(json_files), 1)
            written = json.loads(json_files[0].read_text(encoding="utf-8"))
            self.assertEqual(written["abort"]["kind"], "auth")
            self.assertEqual(written["abort"]["exit_code"], 4)
            self.assertFalse(written["campaign_complete"])
            self.assertEqual(written["judge"], "stub-judge-model")
            self.assertEqual(written["results"]["pairs"], [])
            self.assertEqual(len(list(out_dir.glob("cli-b10-auth-*.report.md"))), 1)
        finally:
            import shutil

            shutil.rmtree(out_dir, ignore_errors=True)

    def test_cli_rejects_zero_or_negative_runs_as_configuration_without_traceback(self):
        import contextlib
        import io

        for value in ("0", "-2"):
            with self.subTest(runs=value):
                built = []
                original = subject_run._build_adapter
                subject_run._build_adapter = lambda role, backend, model: built.append(role)
                stderr = io.StringIO()
                try:
                    with contextlib.redirect_stderr(stderr):
                        code = subject_run.main(["--measure", "--runs", value])
                finally:
                    subject_run._build_adapter = original
                self.assertEqual(code, 2)
                self.assertEqual(built, [])
                self.assertIn("configuration", stderr.getvalue())
                self.assertIn("--runs", stderr.getvalue())
                self.assertNotIn("Traceback", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
