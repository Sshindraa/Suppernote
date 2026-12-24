import contextlib
import copy
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import helpers
import check_leak
import loader

REF = "Bonjour, votre carte cadeau de cinquante euros est valable un an chez nous, merci de votre confiance et à très bientôt"


def heldout_case():
    c = copy.deepcopy(helpers.fixture("FIXTURE_email.json"))
    c.update({"id": "c99-heldout-factice", "split": "heldout", "reference": REF,
              "brief": "FIXTURE heldout : prévenir le client que sa carte cadeau arrive à expiration le mois prochain sans le relancer"})
    return c


class Leak(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        self.cases = os.path.join(self.root, "cases")
        self.prompts = os.path.join(self.root, "prompts")
        os.makedirs(self.prompts)
        helpers.write_case_dir(self.cases, dev=[helpers.fixture("FIXTURE_email.json")], heldout=[heldout_case()])

    def tearDown(self):
        self.tmp.cleanup()

    def prompt(self, text, name="p.md"):
        path = os.path.join(self.prompts, name)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
        return path

    def check(self, path, **kw):
        return check_leak.check(path, cases_dir=self.cases, prompts_dir=self.prompts, **kw)[0]

    def test_prompt_propre(self):
        p = self.prompt("Tu rédiges des messages sobres. Vouvoie le destinataire.")
        self.assertEqual(self.check(p), [])

    def test_fuite_reference_phrase_8_mots(self):
        p = self.prompt("Exemple : votre carte cadeau de cinquante euros est valable un an chez nous.")
        leaks = self.check(p)
        self.assertTrue(leaks)
        self.assertEqual(leaks[0]["case"], "c99-heldout-factice")

    def test_fuite_reference_meme_avec_casse_et_ponctuation_differentes(self):
        p = self.prompt("VOTRE CARTE CADEAU de cinquante euros... est valable, un an chez nous !")
        self.assertTrue(self.check(p))

    def test_fuite_brief(self):
        p = self.prompt("Cas : prévenir le client que sa carte cadeau arrive à expiration le mois prochain.")
        self.assertTrue(self.check(p))

    def test_fuite_id(self):
        p = self.prompt("cf. cas c99-heldout-factice")
        self.assertEqual(self.check(p)[0]["kind"], "id")

    def test_phrase_courte_commune_pas_une_fuite(self):
        p = self.prompt("Votre carte cadeau est valable. Merci de votre confiance.")
        self.assertEqual(self.check(p), [])

    def test_fuite_dans_un_skill_reference(self):
        skills = os.path.join(self.root, "skills")
        os.makedirs(skills)
        with open(os.path.join(skills, "annexe.md"), "w", encoding="utf-8") as f:
            f.write("Exemple : votre carte cadeau de cinquante euros est valable un an chez nous")
        p = self.prompt("Suis les règles de ../skills/annexe.md pour le style.")
        leaks = self.check(p)
        self.assertTrue(any("annexe.md" in l["file"] for l in leaks), leaks)

    def test_cli_echoue_avec_code_1(self):
        p = self.prompt("cf. cas c99-heldout-factice")
        with mock.patch.object(loader, "CASES_DIR", self.cases):
            rc = check_leak.main(["--prompt", p])
        self.assertEqual(rc, 1)

    def test_cli_propre_code_0(self):
        p = self.prompt("Rédige sobrement.")
        with mock.patch.object(loader, "CASES_DIR", self.cases):
            rc = check_leak.main(["--prompt", p])
        self.assertEqual(rc, 0)

    # --- entrées fournies explicitement : jamais ignorées en silence ---

    def cli(self, *argv):
        err = io.StringIO()
        with mock.patch.object(loader, "CASES_DIR", self.cases), \
                contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(err):
            rc = check_leak.main(list(argv))
        return rc, out.getvalue(), err.getvalue()

    def test_extra_absent_echoue_avec_code_2(self):
        p = self.prompt("Rédige sobrement.")
        missing = os.path.join(self.root, "inexistant.md")
        rc, out, err = self.cli("--prompt", p, "--extra", missing)
        self.assertEqual(rc, 2)
        self.assertNotIn("OK", out)
        self.assertIn("inexistant.md", err)

    def test_extra_absent_leve_une_erreur_dans_l_api(self):
        with self.assertRaises(check_leak.LeakInputError):
            self.check(self.prompt("Rédige sobrement."), extra_paths=[os.path.join(self.root, "inexistant.md")])

    def test_extra_absent_parmi_des_extras_valides_echoue_quand_meme(self):
        ok = self.prompt("Rédige sobrement.", "ok.md")
        rc, out, _ = self.cli("--extra", ok, os.path.join(self.root, "inexistant.md"))
        self.assertEqual(rc, 2)
        self.assertNotIn("OK", out)

    def test_extra_absent_ne_masque_pas_une_fuite_mais_reste_une_erreur(self):
        leaky = self.prompt("cf. cas c99-heldout-factice", "fuite.md")
        rc, _, _ = self.cli("--extra", leaky, os.path.join(self.root, "inexistant.md"))
        self.assertEqual(rc, 2)

    def test_prompt_absent_echoue_avec_code_2(self):
        rc, out, _ = self.cli("--prompt", os.path.join(self.root, "inexistant.md"))
        self.assertEqual(rc, 2)
        self.assertNotIn("OK", out)

    def test_extra_repertoire_echoue_avec_code_2(self):
        rc, out, _ = self.cli("--extra", self.root)
        self.assertEqual(rc, 2)
        self.assertNotIn("OK", out)

    def test_extra_chaine_vide_echoue_avec_code_2(self):
        rc, _, _ = self.cli("--extra", "")
        self.assertEqual(rc, 2)

    def test_extra_non_utf8_echoue_avec_code_2(self):
        path = os.path.join(self.root, "binaire.md")
        with open(path, "wb") as f:
            f.write(b"\xff\xfe\x00\x80 pas de l'utf-8")
        rc, out, _ = self.cli("--extra", path)
        self.assertEqual(rc, 2)
        self.assertNotIn("OK", out)

    @unittest.skipIf(hasattr(os, "geteuid") and os.geteuid() == 0, "root lit tout")
    def test_extra_illisible_echoue_avec_code_2(self):
        path = self.prompt("Rédige sobrement.", "secret.md")
        os.chmod(path, 0)
        try:
            rc, out, _ = self.cli("--extra", path)
        finally:
            os.chmod(path, 0o600)
        self.assertEqual(rc, 2)
        self.assertNotIn("OK", out)

    def test_extra_valide_propre_code_0(self):
        ok = self.prompt("Rédige sobrement.", "ok.md")
        rc, out, _ = self.cli("--extra", ok)
        self.assertEqual(rc, 0)
        self.assertIn("OK", out)

    def test_extra_valide_avec_fuite_code_1(self):
        leaky = self.prompt("cf. cas c99-heldout-factice", "fuite.md")
        rc, _, err = self.cli("--extra", leaky)
        self.assertEqual(rc, 1)
        self.assertIn("c99-heldout-factice", err)

    def test_reference_facultative_inexistante_reste_ignoree(self):
        p = self.prompt("Voir aussi annexe-absente.md et ../skills/introuvable.md pour le style.")
        rc, out, _ = self.cli("--prompt", p)
        self.assertEqual(rc, 0)
        self.assertIn("OK", out)

    def test_reference_existante_mais_illisible_echoue(self):
        annexe = os.path.join(self.root, "annexe.md")
        with open(annexe, "wb") as f:
            f.write(b"\xff\xfe\x00\x80")
        p = self.prompt("Suis les règles de ../annexe.md.")
        rc, out, _ = self.cli("--prompt", p)
        self.assertEqual(rc, 2)
        self.assertNotIn("OK", out)

    def test_prompt_relatif_resolu_depuis_evals_content_comme_run_py(self):
        rel = os.path.join("prompts", "README.md")
        base = os.path.join(helpers.CONTENT_DIR, rel)
        self.assertTrue(os.path.isfile(base))
        with mock.patch.object(loader, "CASES_DIR", self.cases), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(check_leak.main(["--prompt", rel]), 0)

    def test_cli_sous_processus_extra_absent(self):
        script = os.path.join(helpers.CONTENT_DIR, "check_leak.py")
        proc = subprocess.run([sys.executable, script, "--extra", os.path.join(self.root, "inexistant.md")],
                              capture_output=True, text=True, env=dict(os.environ, PYTHONDONTWRITEBYTECODE="1"))
        self.assertEqual(proc.returncode, 2, proc.stdout + proc.stderr)
        self.assertNotIn("OK", proc.stdout)
        self.assertIn("inexistant.md", proc.stderr)

    def test_split_dev_ne_charge_jamais_heldout(self):
        seen = []
        real_glob = loader.glob.glob

        def spy(pattern, *a, **k):
            seen.append(pattern)
            return real_glob(pattern, *a, **k)

        with mock.patch.object(loader.glob, "glob", spy):
            cases = loader.load_split("dev", self.cases)
        self.assertEqual([c["id"] for c in cases], ["FIXTURE-email-essai"])
        self.assertFalse([s for s in seen if "heldout" in s], seen)

    def test_producer_view_ne_contient_ni_reference_ni_must_include(self):
        v = loader.producer_view(heldout_case())
        self.assertEqual(sorted(v), ["brief", "canal", "data", "length"])
        self.assertNotIn(REF, json.dumps(v, ensure_ascii=False))


if __name__ == "__main__":
    unittest.main()
