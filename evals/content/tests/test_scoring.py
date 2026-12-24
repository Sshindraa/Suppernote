import unittest

import helpers
import scoring


def verdicts(rubric, **overrides):
    """Tous les critères PASS, sauf ceux de `overrides` (id -> verdict)."""
    return {c["id"]: {"verdict": overrides.get(c["id"], "PASS"), "evidence": "x"} for c in rubric["criteria"]}


class CaseOutcome(unittest.TestCase):
    def setUp(self):
        self.rubric = helpers.rubric()

    def test_tout_pass(self):
        self.assertEqual(scoring.case_outcome(self.rubric, verdicts(self.rubric)), ("PASS", 1.0))

    def test_obligatoire_en_echec_sans_erreur_de_juge_est_fail_note(self):
        verdict, score = scoring.case_outcome(self.rubric, verdicts(self.rubric, M2_vouvoiement="FAIL"))
        self.assertEqual(verdict, "FAIL")
        self.assertIsNotNone(score)

    def test_judge_error_seul(self):
        crit = verdicts(self.rubric, W1_ton_marque="JUDGE_ERROR")
        self.assertEqual(scoring.case_outcome(self.rubric, crit), ("JUDGE_ERROR", None))

    def test_judge_error_prime_sur_un_obligatoire_en_echec(self):
        # Sinon : FAIL avec weighted_score=None, qui fait planter l'agrégation du rapport.
        crit = verdicts(self.rubric, M2_vouvoiement="FAIL", M3_aucune_invention="JUDGE_ERROR")
        self.assertEqual(scoring.case_outcome(self.rubric, crit), ("JUDGE_ERROR", None))


if __name__ == "__main__":
    unittest.main()
