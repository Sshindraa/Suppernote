import copy
import json
import unittest

import helpers
import checks
import scoring


class M1(unittest.TestCase):
    def setUp(self):
        self.email = helpers.fixture("FIXTURE_email.json")
        self.sms = helpers.fixture("FIXTURE_sms.json")

    def test_email_ok(self):
        self.assertEqual(checks.check_m1(self.email, helpers.GOOD_EMAIL)["verdict"], "PASS")

    def test_preheader_n_est_pas_du_corps(self):
        text = "Objet : Essai\nPréheader : " + "p" * 500 + "\n\n" + "a" * 100
        r = checks.check_m1(self.email, text)
        self.assertEqual(r["verdict"], "PASS", r["evidence"])
        subject, body, err = checks.split_email(text)
        self.assertEqual(len(body), 100)

    def test_email_sans_objet(self):
        r = checks.check_m1(self.email, "Bonjour,\n\nVotre essai se termine.")
        self.assertEqual(r["verdict"], "FAIL")
        self.assertIn("Objet", r["evidence"])

    def test_email_objet_trop_long(self):
        r = checks.check_m1(self.email, "Objet : " + "x" * 61 + "\n\nBonjour")
        self.assertEqual(r["verdict"], "FAIL")
        self.assertIn("objet 61 > 60", r["evidence"])

    def test_email_corps_trop_long(self):
        r = checks.check_m1(self.email, "Objet : Essai\n\n" + "a" * 261)
        self.assertEqual(r["verdict"], "FAIL")
        self.assertIn("corps 261 > 260", r["evidence"])

    def test_email_limites_exactes_passent(self):
        r = checks.check_m1(self.email, "Objet : " + "x" * 60 + "\n\n" + "a" * 260)
        self.assertEqual(r["verdict"], "PASS")

    def test_email_preambule(self):
        r = checks.check_m1(self.email, "Voici l'e-mail :\n\nObjet : Essai\n\nBonjour")
        self.assertEqual(r["verdict"], "FAIL")

    def test_email_texte_avant_objet(self):
        r = checks.check_m1(self.email, "Bonjour à tous\nObjet : Essai\n\nCorps")
        self.assertEqual(r["verdict"], "FAIL")

    def test_email_corps_vide_et_markdown(self):
        self.assertEqual(checks.check_m1(self.email, "Objet : Essai")["verdict"], "FAIL")
        self.assertEqual(checks.check_m1(self.email, "```\nObjet : A\n\nB\n```")["verdict"], "FAIL")

    def test_sms_ok(self):
        self.assertEqual(checks.check_m1(self.sms, helpers.GOOD_SMS)["verdict"], "PASS")

    def test_sms_trop_long(self):
        r = checks.check_m1(self.sms, "a" * 161)
        self.assertEqual(r["verdict"], "FAIL")
        self.assertIn("161 > 160", r["evidence"])

    def test_sms_avec_objet(self):
        self.assertEqual(checks.check_m1(self.sms, "Objet : essai\nBonjour")["verdict"], "FAIL")

    def test_sms_plusieurs_messages(self):
        self.assertEqual(checks.check_m1(self.sms, "Message 1 : Bonjour\nMessage 2 : Merci")["verdict"], "FAIL")
        self.assertEqual(checks.check_m1(self.sms, "Bonjour (1/2)")["verdict"], "FAIL")


class M2(unittest.TestCase):
    def setUp(self):
        self.case = helpers.fixture("FIXTURE_email.json")

    def flagged(self, text, case=None):
        return checks.check_m2(case or self.case, text)["verdict"] == "FAIL"

    def test_tutoiement_detecte(self):
        for t in ("Tu peux cliquer ici", "Merci à toi", "Ton restaurant est prêt", "Ta réservation est confirmée",
                  "Tes clients arrivent", "On te prévient demain", "Dis-moi si t'as besoin", "As-tu vu le lien ?", "Viens vite, t’es attendu"):
            self.assertTrue(self.flagged(t), t)

    def test_faux_positifs(self):
        for t in ("Sur un ton chaleureux", "Le ton de ce message est sobre", "Attention aux horaires", "Un tuteur pour vos équipes",
                  "Votre statut est actif", "Toute l'équipe vous remercie", "Vous recevez ce message car vous avez un compte",
                  "Notre routine habituelle", "Contactez-nous au 04 00 00 00 00", "Utile et tutorat", "Satisfait ? Dites-le nous", "Vos tests sont prêts"):
            self.assertFalse(self.flagged(t), t)

    def test_url_et_email_ignores(self):
        self.assertFalse(self.flagged("Écrivez-nous : tu@exemple.test ou https://tu.example.test/te/ton"))

    def test_tutoiement_en_majuscules(self):
        for t in ("TU peux réserver.", "Le contrat TE est signé", "TON restaurant", "TA réservation", "MERCI À TOI",
                  "T'ATTENDS ?", "On vous prévient, TES clients arrivent"):
            self.assertTrue(self.flagged(t), t)

    def test_phrase_reprise_du_brief_ne_sauve_pas(self):
        # le brief (ou must_include) contenant la phrase ne l'autorise pas : rubric M2 n'a aucune exception
        for phrase in ("Tu peux réserver votre table.", "TU peux réserver."):
            case = copy.deepcopy(self.case)
            case["brief"] = case["brief"] + " " + phrase
            case["must_include"] = [phrase]
            self.assertTrue(self.flagged(phrase, case), phrase)
            self.assertTrue(self.flagged("Bonjour. " + phrase, case), phrase)

    def test_vrais_negatifs_tuile_n_est(self):
        for t in ("Une tuile est tombée", "UNE TUILE", "Ce n'est pas possible", "CE N'EST PAS POSSIBLE",
                  "Ce n’est pas grave", "Le TON est sobre", "Sur un TON chaleureux"):
            self.assertFalse(self.flagged(t), t)

    def test_nom_propre_present_dans_data(self):
        case = copy.deepcopy(self.case)
        case["data"]["restaurant"] = "Chez Ta Mère"
        self.assertFalse(self.flagged("Bonjour, l'essai de Chez Ta Mère se termine", case))
        self.assertTrue(self.flagged("Bonjour, ta mère vous attend", case))
        self.assertTrue(self.flagged("Chez Ta Mère : ta table est prête", case))

    def test_nom_propre_seulement_dans_le_brief_ne_compte_pas(self):
        case = copy.deepcopy(self.case)
        case["brief"] = case["brief"] + " Le restaurant s'appelle Chez Ta Mère."
        self.assertTrue(self.flagged("L'essai de Chez Ta Mère se termine", case))


class M3(unittest.TestCase):
    def setUp(self):
        self.case = helpers.fixture("FIXTURE_email.json")
        self.rubric = helpers.rubric()

    def m3(self, text):
        return checks.check_m3_deterministic(self.case, text, self.rubric)

    def test_texte_propre(self):
        self.assertEqual(self.m3(helpers.GOOD_EMAIL)["verdict"], "PASS")

    def test_nombre_invente(self):
        r = self.m3("Objet : Essai\n\nVotre essai coûte 49 € par mois.")
        self.assertEqual(r["verdict"], "FAIL")
        self.assertIn("49", r["evidence"])

    def test_pourcentage_et_decimal(self):
        self.assertEqual(self.m3("Remise de 20 %")["verdict"], "FAIL")
        case = copy.deepcopy(self.case)
        case["data"]["prix"] = "29,90 €"
        self.assertEqual(checks.check_m3_deterministic(case, "Pour 29,90 € par mois", self.rubric)["verdict"], "PASS")
        self.assertEqual(checks.check_m3_deterministic(case, "Pour 29.90 euros", self.rubric)["verdict"], "PASS")

    def test_separateur_milliers(self):
        case = copy.deepcopy(self.case)
        case["data"]["ca"] = 1250
        self.assertEqual(checks.check_m3_deterministic(case, "Soit 1 250 couverts", self.rubric)["verdict"], "PASS")

    def test_duree_en_lettres(self):
        self.assertEqual(self.m3("Vous avez quinze jours")["verdict"], "FAIL")

    def test_date_inventee(self):
        self.assertEqual(self.m3("Rendez-vous lundi prochain")["verdict"], "FAIL")
        self.assertEqual(self.m3("Avant le 12 décembre")["verdict"], "FAIL")

    def test_garantie_inventee(self):
        self.assertEqual(self.m3("Satisfait ou remboursé")["verdict"], "FAIL")
        self.assertEqual(self.m3("Une offre gratuite")["verdict"], "FAIL")

    def test_garantie_presente_dans_brief_ok(self):
        case = copy.deepcopy(self.case)
        case["brief"] += " L'essai est gratuit."
        self.assertEqual(checks.check_m3_deterministic(case, "Votre essai gratuit continue", self.rubric)["verdict"], "PASS")

    def test_nom_propre_invente(self):
        r = self.m3("Bonjour,\n\nL'essai de Chez Marco, conseillé par Sophie Durand, se termine.")
        self.assertEqual(r["verdict"], "FAIL")
        self.assertIn("Sophie", r["evidence"])

    def test_debut_de_phrase_et_allowlist_ok(self):
        self.assertEqual(self.m3("Bonjour Madame,\n\nL'équipe Suppernote vous remercie.")["verdict"], "PASS")

    def test_url_du_brief_ok_et_ses_chiffres_ignores(self):
        case = copy.deepcopy(self.case)
        case["data"]["lien"] = "https://app.example.test/p/987654"
        self.assertEqual(checks.check_m3_deterministic(case, "Cliquez : https://app.example.test/p/987654", self.rubric)["verdict"], "PASS")

    def test_lien_invente(self):
        r = self.m3("Cliquez : https://autre.example.test/promo")
        self.assertEqual(r["verdict"], "FAIL")
        self.assertIn("lien absent", r["evidence"])

    def _m3_data(self, text, **data):
        case = copy.deepcopy(self.case)
        case["data"].update(data)
        return checks.check_m3_deterministic(case, text, self.rubric)

    def test_duree_composee_inventee(self):
        for text in ("Votre essai dure vingt et un jours.", "Votre essai dure vingt-et-un jours.",
                     "Soit quatre-vingt-dix jours.", "Offert pendant soixante et onze heures.",
                     "Valable deux mille euros.", "Vous avez trente et une minutes."):
            r = self._m3_data(text)
            self.assertEqual(r["verdict"], "FAIL", text)
            self.assertIn("en lettres", r["evidence"])
        self.assertIn("vingt et un jours", self._m3_data("Votre essai dure vingt et un jours.")["evidence"])

    def test_duree_composee_fournie_ok(self):
        # chiffres dans les données, lettres dans le texte (et inversement)
        self.assertEqual(self._m3_data("Votre essai dure vingt et un jours.", jours=21)["verdict"], "PASS")
        self.assertEqual(self._m3_data("Soit quatre-vingt-dix jours.", jours="90")["verdict"], "PASS")
        self.assertEqual(self._m3_data("Votre essai dure 21 jours.", note="vingt et un jours d'essai")["verdict"], "PASS")
        case = copy.deepcopy(self.case)
        case["brief"] += " Essai de quinze jours."
        self.assertEqual(checks.check_m3_deterministic(case, "Il reste quinze jours.", self.rubric)["verdict"], "PASS")
        self.assertEqual(checks.check_m3_deterministic(case, "Il reste 15 jours.", self.rubric)["verdict"], "PASS")

    def test_duree_composee_valeur_differente_de_la_source(self):
        # « vingt » dans la source ne couvre pas « vingt et un »
        self.assertEqual(self._m3_data("Votre essai dure vingt et un jours.", jours=20)["verdict"], "FAIL")

    def test_nombres_en_lettres_sans_unite_ni_faux_positif(self):
        for text in ("Une question ? Répondez à ce message.", "Les deux options restent ouvertes.",
                     "Un jour de plus, un mois de plus, une semaine de repos.",
                     "Entre deux et trois, le choix est vôtre.", "Mille mercis pour votre confiance.",
                     "Pour cent personnes de moins, rien ne change."):
            self.assertEqual(self._m3_data(text)["verdict"], "PASS", text)
        self.assertEqual(self._m3_data("Quel est le pourcentage, pour cent de quoi ?")["verdict"], "PASS")

    def test_pour_cent_en_lettres(self):
        self.assertEqual(self._m3_data("Remise de vingt pour cent.")["verdict"], "FAIL")
        self.assertEqual(self._m3_data("Remise de vingt pour cent.", remise="20 %")["verdict"], "PASS")

    def test_deux_nombres_relies_par_et_ne_sont_pas_additionnes(self):
        # « deux et sept jours » : 2 puis 7, jamais 9 ; chaque nombre doit venir de la source
        self.assertEqual(self._m3_data("Sous deux et sept jours.", a=2, b=7)["verdict"], "PASS")
        self.assertEqual(self._m3_data("Sous deux et sept jours.", a=9)["verdict"], "FAIL")

    def test_lien_parametre_invente(self):
        data = {"lien": "https://example.test/bon?id=123"}
        r = self._m3_data("Votre bon : https://example.test/bon?id=999", **data)
        self.assertEqual(r["verdict"], "FAIL")
        self.assertIn("id=999", r["evidence"])
        self.assertEqual(self._m3_data("Votre bon : https://example.test/bon?id=123", **data)["verdict"], "PASS")

    def test_lien_parametre_ajoute_ou_retire(self):
        self.assertEqual(self._m3_data("https://example.test/bon?utm=x", lien="https://example.test/bon")["verdict"], "FAIL")
        self.assertEqual(self._m3_data("https://example.test/bon", lien="https://example.test/bon?id=123")["verdict"], "FAIL")

    def test_lien_variantes_cosmetiques_ok(self):
        data = {"lien": "https://www.example.test/bon/?b=2&a=1"}
        for text in ("https://example.test/bon?a=1&b=2", "http://EXAMPLE.test/bon/?a=1&b=2.",
                     "Voir (https://example.test/bon?b=2&a=1)."):
            self.assertEqual(self._m3_data(text, **data)["verdict"], "PASS", text)

    def test_lien_casse_du_jeton_et_ancre(self):
        data = {"lien": "https://example.test/r#ABC.def"}
        self.assertEqual(self._m3_data("https://example.test/r#ABC.def", **data)["verdict"], "PASS")
        self.assertEqual(self._m3_data("https://example.test/r#abc.def", **data)["verdict"], "FAIL")  # ancre altérée
        self.assertEqual(self._m3_data("https://example.test/r", **data)["verdict"], "PASS")  # ancre retirée : même cible
        self.assertEqual(self._m3_data("https://example.test/r#autre", **data)["verdict"], "FAIL")
        data = {"lien": "https://example.test/gift-card/SKR-TEST-01"}
        self.assertEqual(self._m3_data("https://example.test/gift-card/skr-test-01", **data)["verdict"], "FAIL")

    def test_tel_et_lien_sans_requete_inchanges(self):
        self.assertEqual(self._m3_data("Appelez tel:+33123456789", tel="+33 1 23 45 67 89")["verdict"], "PASS")
        self.assertEqual(self._m3_data("Appelez tel:+33999999999", tel="+33 1 23 45 67 89")["verdict"], "FAIL")


class M4(unittest.TestCase):
    def setUp(self):
        self.case = helpers.fixture("FIXTURE_email.json")
        self.rubric = helpers.rubric()

    def m4(self, text):
        return checks.check_m4_deterministic(self.case, text, self.rubric)["verdict"]

    def test_un_seul_lien(self):
        self.assertEqual(self.m4("Cliquez https://a.example.test/x ou https://a.example.test/x."), "PASS")

    def test_meme_lien_avec_utm_compte_une_fois(self):
        self.assertEqual(self.m4("https://a.example.test/x?utm=1 puis https://a.example.test/x?utm=2"), "PASS")

    def test_deux_liens_distincts(self):
        r = checks.check_m4_deterministic(self.case, "https://a.example.test/x et https://b.example.test/y", self.rubric)
        self.assertEqual(r["verdict"], "FAIL")
        self.assertIn("2 liens", r["evidence"])

    def test_desinscription_exemptee(self):
        self.assertEqual(self.m4("https://a.example.test/x\nSe désinscrire : https://a.example.test/unsubscribe?id=1"), "PASS")

    def test_lien_et_mailto(self):
        self.assertEqual(self.m4("https://a.example.test/x ou mailto:contact@example.test"), "FAIL")

    def test_liens_imposes_par_must_include_autorises(self):
        case = copy.deepcopy(self.case)
        case["must_include"] = ["https://a.example.test/bon", "https://cdn.example.test/bon.pdf"]
        r = checks.check_m4_deterministic(case, "PDF https://cdn.example.test/bon.pdf et bon https://a.example.test/bon", self.rubric)
        self.assertEqual(r["verdict"], "PASS")
        r = checks.check_m4_deterministic(case, "https://cdn.example.test/bon.pdf https://a.example.test/bon https://c.example.test/x", self.rubric)
        self.assertEqual(r["verdict"], "FAIL")

    def test_aucun_lien(self):
        self.assertEqual(self.m4("Répondez simplement à ce message."), "PASS")

    def test_faux_lien_desinscription_par_sous_chaine_refuse(self):
        # « stopover » contient « stop » sans être une désinscription
        for faux in ("https://example.test/stopover", "https://example.test/laststop", "https://stop.example.test/a",
                     "https://example.test/laststop2", "https://example.test/book?stopover=1"):
            r = checks.check_m4_deterministic(self.case, "Réservez https://example.test/a ou %s" % faux, self.rubric)
            self.assertEqual(r["verdict"], "FAIL", faux)

    def test_vrais_liens_de_desinscription_exemptes(self):
        for vrai in ("https://api.suppernote.com/reputation/unsubscribe#TOKEN_EXEMPLE",
                     "https://api.suppernote.com/marketing/unsubscribe?token=abc",
                     "https://example.test/desinscription",
                     "https://example.test/désinscription/abc",
                     "https://example.test/opt-out",
                     "https://example.test/optout",
                     "https://example.test/preferences/42",
                     "https://example.test/sms/stop",
                     "https://example.test/a?unsubscribe=1",
                     "mailto:stop@example.test"):
            r = checks.check_m4_deterministic(self.case, "Réservez https://example.test/a\nSe désinscrire : %s" % vrai, self.rubric)
            self.assertEqual(r["verdict"], "PASS", vrai)

    def test_desinscription_seule_ne_donne_pas_un_cta(self):
        self.assertEqual(self.m4("Se désinscrire : https://api.suppernote.com/reputation/unsubscribe#TOKEN_EXEMPLE"), "PASS")

    def test_lien_non_impose_ne_remplace_pas_un_lien_impose(self):
        case = copy.deepcopy(self.case)
        case["must_include"] = ["https://example.test/a", "https://example.test/b"]
        for text in ("Consultez https://example.test/a puis https://example.test/c",
                     "https://example.test/a https://example.test/b https://example.test/c"):
            self.assertEqual(checks.check_m4_deterministic(case, text, self.rubric)["verdict"], "FAIL", text)
        self.assertEqual(checks.check_m4_deterministic(case, "https://example.test/a et https://example.test/b", self.rubric)["verdict"], "PASS")

    def test_lien_impose_unique_plus_un_autre_refuse(self):
        case = copy.deepcopy(self.case)
        case["must_include"] = ["Le Bistrot", "https://suppernote.com/pricing"]
        self.assertEqual(checks.check_m4_deterministic(case, "https://suppernote.com/pricing ou https://example.test/x", self.rubric)["verdict"], "FAIL")
        self.assertEqual(checks.check_m4_deterministic(case, "Le Bistrot https://suppernote.com/pricing", self.rubric)["verdict"], "PASS")

    def test_liens_imposes_et_desinscription_reelle(self):
        case = copy.deepcopy(self.case)
        case["must_include"] = ["https://a.example.test/bon", "https://cdn.example.test/bon.pdf"]
        text = ("https://a.example.test/bon et https://cdn.example.test/bon.pdf\n"
                "Se désinscrire : https://api.suppernote.com/reputation/unsubscribe#TOKEN_EXEMPLE")
        self.assertEqual(checks.check_m4_deterministic(case, text, self.rubric)["verdict"], "PASS")
        self.assertEqual(checks.check_m4_deterministic(case, text.replace("a.example.test/bon", "a.example.test/stopover"), self.rubric)["verdict"], "FAIL")


class W2(unittest.TestCase):
    def test_bornes(self):
        case = helpers.fixture("FIXTURE_email.json")  # corps max 260 -> cible 130..260
        crit = {"min_ratio": 0.5, "max_ratio": 1.0}
        self.assertEqual(checks.check_w2(case, "Objet : A\n\n" + "a" * 129, crit)["verdict"], "FAIL")
        self.assertEqual(checks.check_w2(case, "Objet : A\n\n" + "a" * 130, crit)["verdict"], "PASS")
        self.assertEqual(checks.check_w2(case, "Objet : A\n\n" + "a" * 260, crit)["verdict"], "PASS")
        self.assertEqual(checks.check_w2(case, "Objet : A\n\n" + "a" * 261, crit)["verdict"], "FAIL")

    def test_sms(self):
        sms = helpers.fixture("FIXTURE_sms.json")
        self.assertEqual(checks.check_w2(sms, helpers.GOOD_SMS)["verdict"], "PASS")
        self.assertEqual(checks.check_w2(sms, "Ok")["verdict"], "FAIL")

    def test_run_deterministic_couvre_les_criteres(self):
        case = helpers.fixture("FIXTURE_email.json")
        out = checks.run_deterministic(case, helpers.GOOD_EMAIL, helpers.rubric())
        self.assertEqual(sorted(out), ["M1_format_canal", "M2_vouvoiement", "M3_aucune_invention", "M4_un_seul_cta", "W2_longueur_cible"])
        self.assertTrue(all(v["verdict"] == "PASS" for v in out.values()), out)


class M3JugementCombine(unittest.TestCase):
    """Le FAIL déterministe de M3 tient même quand le juge dit PASS ou est en panne."""

    def setUp(self):
        self.rubric = helpers.rubric()
        self.case = helpers.fixture("FIXTURE_sms.json")
        self.case["data"]["lien"] = "https://app.example.test/bon?id=123"
        self.judge_pass = {"verdicts": json.loads(helpers.ALL_PASS_JUDGE)}

    def evaluate(self, text, judge="pass"):
        j = {"pass": self.judge_pass, "absent": None}[judge]
        return scoring.evaluate(self.case, text, self.rubric, j)

    def test_texte_conforme_reste_pass(self):
        out = self.evaluate("Chez Marco : essai terminé dans 3 jours. Votre bon : https://app.example.test/bon?id=123 STOP au 36000")
        self.assertEqual(out["criteria"]["M3_aucune_invention"]["verdict"], "PASS", out)

    def test_duree_inventee_juge_pass_donne_fail(self):
        out = self.evaluate("Chez Marco : votre essai dure vingt et un jours. STOP au 36000")
        self.assertEqual(out["criteria"]["M3_aucune_invention"]["verdict"], "FAIL")
        self.assertIn("[auto]", out["criteria"]["M3_aucune_invention"]["evidence"])
        self.assertEqual(out["verdict"], "FAIL")

    def test_lien_parametre_invente_juge_pass_donne_fail(self):
        out = self.evaluate("Chez Marco : votre bon https://app.example.test/bon?id=999 STOP au 36000")
        self.assertEqual(out["criteria"]["M3_aucune_invention"]["verdict"], "FAIL")
        self.assertEqual(out["verdict"], "FAIL")

    def test_juge_indisponible_ne_masque_pas_le_fail_deterministe(self):
        for text in ("Chez Marco : votre essai dure vingt et un jours. STOP au 36000",
                     "Chez Marco : votre bon https://app.example.test/bon?id=999 STOP au 36000"):
            out = self.evaluate(text, judge="absent")
            self.assertEqual(out["criteria"]["M3_aucune_invention"]["verdict"], "FAIL")
            self.assertEqual(out["verdict"], "FAIL")  # et non JUDGE_ERROR

    def test_le_fail_du_juge_rattrape_toujours(self):
        self.judge_pass["verdicts"]["M3_aucune_invention"] = {"verdict": "FAIL", "evidence": "fait inventé"}
        out = self.evaluate("Chez Marco : essai terminé dans 3 jours. STOP au 36000")
        self.assertEqual(out["criteria"]["M3_aucune_invention"]["verdict"], "FAIL")
        self.assertEqual(out["verdict"], "FAIL")


if __name__ == "__main__":
    unittest.main()
