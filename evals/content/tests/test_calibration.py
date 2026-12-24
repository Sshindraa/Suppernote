"""Calibration du juge sur des sorties figées : outil d'accord, convention M4, anti-contamination. Hors ligne."""
import json
import os
import re
import unittest

import helpers
import calibrate_judge
import judge
import llm
import loader
import scoring

LABELS = os.path.join(helpers.CONTENT_DIR, "calibration", "qa-1.json")
SPEC = llm.ModelSpec("hermes", "gpt-6.2-sol", "openai-codex")
JUDGED = ("M3_aucune_invention", "M4_un_seul_cta", "M5_mentions_obligatoires", "W1_ton_marque", "W3_informations_cles")


def scripted_call(items, flips=()):
    """Faux juge : rend les étiquettes de l'item dont la sortie figure dans le prompt.

    flips : {(item_id, critère)} dont le verdict est inversé (désaccord volontaire).
    """
    by_output = {it["output"]: it for it in items}

    def call(spec, system, user, timeout_s):
        found = [it for out, it in by_output.items() if "<texte>\n%s\n</texte>" % out in user]
        assert len(found) == 1, "sortie non retrouvée dans le prompt du juge"
        it = found[0]
        body = {}
        for cid in JUDGED:
            if cid not in user:
                continue
            v = it["labels"][cid]["verdict"]
            if (it["id"], cid) in flips:
                v = "FAIL" if v == "PASS" else "PASS"
            body[cid] = {"verdict": v, "evidence": "scripté"}
        return helpers.fake_resp(json.dumps(body))

    return call


class Fixture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = calibrate_judge.load_labels(LABELS)
        cls.cases = {c["id"]: c for c in loader.load_split("dev")}
        cls.rubric = helpers.rubric()

    def test_dix_sorties_et_huit_criteres(self):
        items = self.doc["items"]
        self.assertEqual(len(items), 10)
        ids = [c["id"] for c in self.rubric["criteria"]]
        for it in items:
            self.assertEqual(sorted(it["labels"]), sorted(ids), it["id"])
            self.assertIn(it["case_id"], self.cases)
            self.assertTrue(it["output"].strip())

    def test_cible_declaree(self):
        self.assertEqual(self.doc["target_agreement"], 0.9)

    def test_etiquettes_inchangees_par_rapport_a_la_preuve_qa(self):
        """Les erreurs de faits et de CTA citées par la carte restent étiquetées FAIL."""
        lab = {it["id"]: it["labels"] for it in self.doc["items"]}
        self.assertEqual(lab["c06-onboarding-deux-canaux__2"]["M3_aucune_invention"]["verdict"], "FAIL")
        self.assertEqual(lab["c01-essai-j3-bilan__3"]["M3_aucune_invention"]["verdict"], "FAIL")
        self.assertEqual(lab["c01-essai-j3-bilan__3"]["W3_informations_cles"]["verdict"], "FAIL")
        self.assertEqual(lab["c01-essai-j3-bilan__1"]["M4_un_seul_cta"]["verdict"], "FAIL")
        self.assertEqual(lab["c19-sms-confirmation-sans-lien__1"]["M4_un_seul_cta"]["verdict"], "PASS")

    def test_load_labels_refuse_verdict_invalide_et_doublon(self):
        import tempfile

        bad = json.loads(json.dumps(self.doc))
        bad["items"][0]["labels"]["M3_aucune_invention"]["verdict"] = "OK"
        dup = json.loads(json.dumps(self.doc))
        dup["items"].append(dup["items"][0])
        with tempfile.TemporaryDirectory() as d:
            for name, doc in (("bad.json", bad), ("dup.json", dup)):
                p = os.path.join(d, name)
                with open(p, "w", encoding="utf-8") as f:
                    json.dump(doc, f)
                with self.assertRaises(ValueError, msg=name):
                    calibrate_judge.load_labels(p)


class Agreement(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = calibrate_judge.load_labels(LABELS)
        cls.cases = {c["id"]: c for c in loader.load_split("dev")}
        cls.rubric = helpers.rubric()

    def replay(self, flips=()):
        call = scripted_call(self.doc["items"], flips)
        return calibrate_judge.judge_items(self.doc["items"], self.cases, self.rubric, SPEC, call)

    def test_juge_parfait_accord_total_sur_tous_les_criteres(self):
        """Contrôles déterministes + juge fidèle aux étiquettes = 10/10 partout : les contrôles auto ne contredisent aucune étiquette."""
        results, errors, _ = self.replay()
        self.assertEqual(errors, {})
        stats = calibrate_judge.compare_verdicts(self.doc["items"], results)
        for cid, s in stats.items():
            self.assertEqual((s["agree"], s["total"]), (10, 10), "%s : %s" % (cid, s["disagreements"]))

    def test_trois_desaccords_font_sept_sur_dix_et_sont_signales(self):
        flips = {("c01-essai-j3-bilan__3", "M3_aucune_invention"), ("c06-onboarding-deux-canaux__1", "M3_aucune_invention"), ("c06-onboarding-deux-canaux__2", "M3_aucune_invention")}
        results, _, _ = self.replay(flips)
        stats = calibrate_judge.compare_verdicts(self.doc["items"], results, ["M3_aucune_invention"])
        self.assertEqual(stats["M3_aucune_invention"]["agree"], 7)
        self.assertEqual(sorted(d["id"] for d in stats["M3_aucune_invention"]["disagreements"]), sorted(i for i, _ in flips))
        text, ok = calibrate_judge.format_report(stats, 0.9)
        self.assertFalse(ok)
        self.assertIn("< cible 90 %", text)

    def test_juge_error_ou_critere_absent_n_est_jamais_un_accord(self):
        items = self.doc["items"][:2]
        results = {items[0]["id"]: {"M3_aucune_invention": "JUDGE_ERROR"}, items[1]["id"]: {}}
        stats = calibrate_judge.compare_verdicts(items, results, ["M3_aucune_invention"])
        self.assertEqual(stats["M3_aucune_invention"]["agree"], 0)
        self.assertEqual([d["harness"] for d in stats["M3_aucune_invention"]["disagreements"]], ["JUDGE_ERROR", "ABSENT"])

    def test_main_code_de_sortie(self):
        import contextlib
        import io

        flips = {("c06-onboarding-deux-canaux__2", "M3_aucune_invention"), ("c01-essai-j3-bilan__3", "M3_aucune_invention")}
        for fl, expected in (((), 0), (set(list(flips)[:1]), 0), (flips, 1)):  # 9/10 atteint la cible, 8/10 non
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = calibrate_judge.main(["--labels", LABELS, "--judge", "gpt-6.2-sol"], call=scripted_call(self.doc["items"], fl))
            self.assertEqual(code, expected, buf.getvalue())

    def test_main_refuse_un_cas_heldout(self):
        import tempfile

        doc = json.loads(json.dumps(self.doc))
        doc["items"][0]["case_id"] = "h01-inexistant-en-dev"
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "l.json")
            with open(p, "w", encoding="utf-8") as f:
                json.dump(doc, f)
            self.assertEqual(calibrate_judge.main(["--labels", p], call=lambda *a: None), 2)


class Consignes(unittest.TestCase):
    """La convention est écrite dans la rubric, vue par le juge, et ne recopie aucune sortie étiquetée."""

    @classmethod
    def setUpClass(cls):
        cls.rubric = helpers.rubric()
        cls.crit = {c["id"]: c for c in cls.rubric["criteria"]}
        cls.doc = calibrate_judge.load_labels(LABELS)
        cls.case = helpers.fixture("FIXTURE_email.json")

    def prompt(self):
        return judge.build_prompt(self.case, "Objet : x\n\nCorps.", self.rubric)

    def test_m4_convention_explicite_sur_les_actions_conditionnelles(self):
        conv = self.crit["M4_un_seul_cta"]["convention"].lower()
        for mot in ("conditionnelles", "alternative", "seconde action", "sous-étapes", "constat"):
            self.assertIn(mot, conv)
        instr = self.crit["M4_un_seul_cta"]["judge_instruction"].lower()
        for mot in ("conditionnelles", "alternatives", "de repli", "constat sans consigne", "sous-étapes"):
            self.assertIn(mot, instr)
        self.assertIn(instr[:60], self.prompt().lower())

    def test_m3_et_w3_couvrent_contradiction_et_deformation(self):
        m3 = self.crit["M3_aucune_invention"]["judge_instruction"]
        w3 = self.crit["W3_informations_cles"]["judge_instruction"]
        for mot in ("CONTREDIT", "DÉFORMÉ", "condition cumulative", "durée totale", "chronologie"):
            self.assertIn(mot, m3)
        for mot in ("contredite", "condition d'accès", "quantificateur", "chronologie"):
            self.assertIn(mot, w3)
        p = self.prompt()
        self.assertIn("CONTREDIT", p)
        self.assertIn("quantificateur", p)

    def test_m3_garde_les_exclusions_anti_faux_positifs(self):
        m3 = self.crit["M3_aucune_invention"]["judge_instruction"]
        for mot in ("formules de politesse", "libellés d'interface", "encouragements sans engagement"):
            self.assertIn(mot, m3)

    def test_aucune_consigne_ne_recopie_une_sortie_etiquetee(self):
        """Pas de passage de 5 mots communs : sinon l'accord mesuré sur ces sorties ne prouve rien."""

        def shingles(text, n=5):
            w = re.findall(r"\w+", text.lower())
            return {" ".join(w[i:i + n]) for i in range(len(w) - n + 1)}

        outputs = set()
        for it in self.doc["items"]:
            outputs |= shingles(it["output"])
        for cid, c in self.crit.items():
            for field in ("judge_instruction", "convention", "description"):
                common = shingles(c.get(field, "")) & outputs
                self.assertFalse(common, "%s.%s recopie une sortie étiquetée : %s" % (cid, field, sorted(common)[:2]))


class Fusion(unittest.TestCase):
    def test_un_fail_juge_sur_m3_ou_m4_fait_echouer_le_cas(self):
        rubric = helpers.rubric()
        case = helpers.fixture("FIXTURE_email.json")
        for cid in ("M3_aucune_invention", "M4_un_seul_cta"):
            verdicts = {k: {"verdict": "PASS", "evidence": "ok"} for k in JUDGED}
            verdicts[cid] = {"verdict": "FAIL", "evidence": "x"}
            ev = scoring.evaluate(case, helpers.GOOD_EMAIL, rubric, {"verdicts": verdicts})
            self.assertEqual(ev["criteria"][cid]["verdict"], "FAIL")
            self.assertEqual(ev["verdict"], "FAIL")


if __name__ == "__main__":
    unittest.main()
