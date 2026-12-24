import json
import unittest

import helpers
import judge
import llm

PRODUCER = llm.ModelSpec("claude", "claude-haiku-5-5", None)
JUDGE = llm.ModelSpec("hermes", "gpt-6.2-sol", "openai-codex")
EXPECTED = ["M3_aucune_invention", "M4_un_seul_cta", "M5_mentions_obligatoires", "W1_ton_marque", "W3_informations_cles"]


class Validation(unittest.TestCase):
    def test_ok(self):
        v, err = judge.validate_response(helpers.ALL_PASS_JUDGE, EXPECTED)
        self.assertIsNone(err)
        self.assertEqual(sorted(v), sorted(EXPECTED))

    def test_ok_avec_bloc_markdown_et_texte_autour(self):
        v, err = judge.validate_response("Voici :\n```json\n%s\n```" % helpers.ALL_PASS_JUDGE, EXPECTED)
        self.assertIsNone(err, err)

    def test_pas_de_json(self):
        self.assertIsNotNone(judge.validate_response("PASS partout", EXPECTED)[1])

    def test_json_casse(self):
        self.assertIsNotNone(judge.validate_response('{"M3_aucune_invention": {"verdict": "PASS"', EXPECTED)[1])

    def test_critere_manquant(self):
        d = json.loads(helpers.ALL_PASS_JUDGE)
        del d["W1_ton_marque"]
        v, err = judge.validate_response(json.dumps(d), EXPECTED)
        self.assertIsNone(v)
        self.assertIn("W1_ton_marque", err)

    def test_critere_inconnu(self):
        d = json.loads(helpers.ALL_PASS_JUDGE)
        d["X9"] = {"verdict": "PASS", "evidence": "x"}
        self.assertIsNotNone(judge.validate_response(json.dumps(d), EXPECTED)[1])

    def test_verdict_invalide(self):
        for bad in ("pass", "OK", "MAYBE", True, None):
            d = json.loads(helpers.ALL_PASS_JUDGE)
            d["W1_ton_marque"]["verdict"] = bad
            self.assertIsNone(judge.validate_response(json.dumps(d), EXPECTED)[0], bad)

    def test_evidence_vide_refusee(self):
        d = json.loads(helpers.ALL_PASS_JUDGE)
        d["W1_ton_marque"]["evidence"] = "  "
        self.assertIsNone(judge.validate_response(json.dumps(d), EXPECTED)[0])


class Retry(unittest.TestCase):
    def setUp(self):
        self.case = helpers.fixture("FIXTURE_email.json")
        self.rubric = helpers.rubric()

    def scripted(self, texts):
        calls = []

        def call(spec, system, user, timeout_s):
            calls.append(user)
            return helpers.fake_resp(texts[min(len(calls) - 1, len(texts) - 1)])

        return call, calls

    def test_premier_essai_valide(self):
        call, calls = self.scripted([helpers.ALL_PASS_JUDGE])
        r = judge.judge_case(self.case, helpers.GOOD_EMAIL, self.rubric, JUDGE, call)
        self.assertIsNone(r["error"])
        self.assertEqual((r["attempts"], len(calls)), (1, 1))

    def test_un_retry_puis_succes(self):
        call, calls = self.scripted(["pas du json", helpers.ALL_PASS_JUDGE])
        r = judge.judge_case(self.case, helpers.GOOD_EMAIL, self.rubric, JUDGE, call)
        self.assertIsNone(r["error"])
        self.assertEqual(r["attempts"], 2)
        self.assertIn("invalide", calls[1])

    def test_deux_echecs_donnent_judge_error_jamais_pass(self):
        call, calls = self.scripted(["nope", "toujours nope"])
        r = judge.judge_case(self.case, helpers.GOOD_EMAIL, self.rubric, JUDGE, call)
        self.assertEqual(len(calls), 2)  # 1 seul retry
        self.assertIsNone(r["verdicts"])
        self.assertTrue(r["error"].startswith("JUDGE_ERROR"))

    def test_erreur_llm_remonte(self):
        def call(spec, system, user, timeout_s):
            raise llm.LLMError("throttle_long", "429", 2940)

        with self.assertRaises(llm.LLMError):
            judge.judge_case(self.case, helpers.GOOD_EMAIL, self.rubric, JUDGE, call)


class Distinct(unittest.TestCase):
    def test_refus_juge_egal_producteur(self):
        with self.assertRaises(judge.JudgeConfigError):
            judge.assert_distinct(JUDGE, JUDGE)

    def test_refus_meme_modele_autre_backend_ou_prefixe(self):
        with self.assertRaises(judge.JudgeConfigError):
            judge.assert_distinct(llm.ModelSpec("hermes", "openai/gpt-6.2-sol", "openai-codex"), JUDGE)

    def test_autre_famille(self):
        degraded, note = judge.assert_distinct(PRODUCER, JUDGE)
        self.assertFalse(degraded)

    def test_meme_famille_autre_palier_est_degrade(self):
        degraded, note = judge.assert_distinct(llm.ModelSpec("hermes", "gpt-6.1-terra", "openai-codex"), JUDGE)
        self.assertTrue(degraded)
        self.assertIn("DÉGRADÉ", note)


class Prompt(unittest.TestCase):
    def test_le_juge_ne_voit_jamais_la_reference(self):
        case = helpers.fixture("FIXTURE_email.json")
        p = judge.build_prompt(case, helpers.GOOD_EMAIL, helpers.rubric())
        self.assertNotIn(case["reference"], p)
        self.assertNotIn("référence", p.lower().replace("référence factice", ""))
        self.assertIn(case["brief"], p)
        self.assertIn("Chez Marco", p)  # data + must_include
        for cid in EXPECTED:
            self.assertIn(cid, p)
        self.assertNotIn("M1_format_canal", p)  # critères déterministes : pas jugés


if __name__ == "__main__":
    unittest.main()
