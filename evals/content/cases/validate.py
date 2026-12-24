#!/usr/bin/env python3
"""Valide les cas e-mail/SMS de evals/content/cases (stdlib uniquement, Python 3.9+).

Contrôles : schéma exact, unicité des ids, cohérence split/dossier, format de source.ref, longueurs,
mentions obligatoires présentes dans la référence, référence dans les limites de longueur, et
fuite de la référence dans le brief ou les données (texte identique ou passage commun trop long).

Usage : python3 evals/content/cases/validate.py [--expect-dev N --expect-heldout M]
Sortie : « OK 20 dev + 5 heldout » (code 0) ou la liste des erreurs (code 1).
"""
import argparse
import difflib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SPLITS = ("dev", "heldout")
CANAUX = ("email", "sms")
TYPES = ("essai", "onboarding", "relance", "reputation", "facturation", "cadeau", "confirmation", "autre")
KEYS = ("id", "split", "canal", "type", "source", "brief", "data", "must_include", "length", "reference")
LENGTH_KEYS = ("subject_max", "body_max_chars", "sms_max_chars")
ID_RE = re.compile(r"^c(\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*$")
REF_RE = re.compile(r"^[A-Za-z0-9_./\-]+@[0-9a-f]{7}$")
URL_RE = re.compile(r"https?://\S+")
# Un passage commun de cette taille (caractères) entre la référence et le brief/les données = fuite.
LEAK_MIN_CHARS = 50


def norm(text):
    return re.sub(r"\s+", " ", text).strip().casefold()


def string_leaves(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            for leaf in string_leaves(item):
                yield leaf
    elif isinstance(value, list):
        for item in value:
            for leaf in string_leaves(item):
                yield leaf


def longest_common(a, b):
    match = difflib.SequenceMatcher(None, a, b, autojunk=False).find_longest_match(0, len(a), 0, len(b))
    return match.size, a[match.a : match.a + match.size]


def check_case(case, split_dir, stem):
    errors = []

    def err(message):
        errors.append(message)

    keys = tuple(case.keys())
    if set(keys) != set(KEYS):
        missing = sorted(set(KEYS) - set(keys))
        extra = sorted(set(keys) - set(KEYS))
        err("champs: manquants=%s en trop=%s" % (missing, extra))
        return errors

    if not isinstance(case["id"], str) or not ID_RE.match(case["id"]):
        err("id invalide (attendu cNN-slug): %r" % (case["id"],))
    elif case["id"] != stem:
        err("id %r différent du nom de fichier %r" % (case["id"], stem))
    if case["split"] not in SPLITS:
        err("split invalide: %r" % (case["split"],))
    elif case["split"] != split_dir:
        err("split %r mais fichier dans %s/" % (case["split"], split_dir))
    if case["canal"] not in CANAUX:
        err("canal invalide: %r" % (case["canal"],))
    if case["type"] not in TYPES:
        err("type invalide: %r" % (case["type"],))

    source = case["source"]
    if not isinstance(source, dict) or set(source.keys()) != {"kind", "ref"}:
        err("source doit contenir exactement kind et ref")
    else:
        if source["kind"] != "repo-template":
            err("source.kind attendu 'repo-template': %r" % (source["kind"],))
        if not isinstance(source["ref"], str) or not REF_RE.match(source["ref"]):
            err("source.ref doit être chemin@sha7: %r" % (source["ref"],))

    for field in ("brief", "reference"):
        if not isinstance(case[field], str) or not case[field].strip():
            err("%s vide ou non texte" % field)

    data = case["data"]
    if not isinstance(data, dict) or set(data.keys()) != {"variables"} or not data["variables"]:
        err("data doit contenir une clé 'variables' non vide")

    must = case["must_include"]
    if not isinstance(must, list) or not must or not all(isinstance(m, str) and m.strip() for m in must):
        err("must_include doit être une liste non vide de chaînes")
        must = []

    length = case["length"]
    if not isinstance(length, dict) or not length or not set(length.keys()) <= set(LENGTH_KEYS):
        err("length: clés autorisées %s" % (LENGTH_KEYS,))
        length = {}
    elif not all(isinstance(v, int) and not isinstance(v, bool) and v > 0 for v in length.values()):
        err("length: valeurs entières > 0 attendues")
        length = {}
    if length and case["canal"] == "email" and not {"subject_max", "body_max_chars"} <= set(length):
        err("canal email: length doit définir subject_max et body_max_chars")
    if length and case["canal"] == "sms" and "sms_max_chars" not in length:
        err("canal sms: length doit définir sms_max_chars")

    if errors or not isinstance(case["reference"], str) or not isinstance(case["brief"], str):
        return errors

    reference = case["reference"]
    # Limites de longueur respectées par la référence humaine (sinon la limite est incohérente).
    if case["canal"] == "sms" and length:
        if len(reference) > length["sms_max_chars"]:
            err("reference SMS: %d caractères > sms_max_chars %d" % (len(reference), length["sms_max_chars"]))
    elif case["canal"] == "email" and length:
        first, _, rest = reference.partition("\n")
        if not first.startswith("Objet : "):
            err("reference e-mail: la première ligne doit commencer par 'Objet : '")
        subject = first[len("Objet : ") :]
        body = rest.lstrip("\n")
        if len(subject) > length["subject_max"]:
            err("reference: objet %d caractères > subject_max %d" % (len(subject), length["subject_max"]))
        if len(body) > length["body_max_chars"]:
            err("reference: corps %d caractères > body_max_chars %d" % (len(body), length["body_max_chars"]))

    for item in must:
        if item not in reference:
            err("must_include %r absent de la référence" % item)

    # Fuite : la référence ne doit pas se trouver dans le brief ni dans les données.
    ref_n = norm(reference)
    brief_n = norm(case["brief"])
    if ref_n in brief_n:
        err("FUITE: le brief contient la référence entière")
    size, passage = longest_common(brief_n, ref_n)
    if size >= LEAK_MIN_CHARS:
        err("FUITE: passage commun brief/référence de %d caractères: %r" % (size, passage))
    data_n = norm(URL_RE.sub(" ", " | ".join(string_leaves(data))))
    if ref_n in data_n:
        err("FUITE: les données contiennent la référence entière")
    size, passage = longest_common(data_n, ref_n)
    if size >= LEAK_MIN_CHARS:
        err("FUITE: passage commun données/référence de %d caractères: %r" % (size, passage))
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--expect-dev", type=int, default=None)
    parser.add_argument("--expect-heldout", type=int, default=None)
    args = parser.parse_args()

    problems = []
    seen = {}
    numbers = {}
    counts = {"dev": 0, "heldout": 0}
    heldout_cases = []
    for split in SPLITS:
        folder = ROOT / split
        if not folder.is_dir():
            problems.append("dossier manquant: %s/" % split)
            continue
        for path in sorted(folder.glob("*.json")):
            label = "%s/%s" % (split, path.name)
            try:
                case = json.loads(path.read_text(encoding="utf-8"))
            except ValueError as exc:
                problems.append("%s: JSON invalide (%s)" % (label, exc))
                continue
            if not isinstance(case, dict):
                problems.append("%s: un objet JSON est attendu" % label)
                continue
            for message in check_case(case, split, path.stem):
                problems.append("%s: %s" % (label, message))
            case_id = case.get("id")
            if case_id in seen:
                problems.append("%s: id en double (déjà dans %s)" % (label, seen[case_id]))
            else:
                seen[case_id] = label
            match = ID_RE.match(case_id) if isinstance(case_id, str) else None
            if match:
                if match.group(1) in numbers and numbers[match.group(1)] != label:
                    problems.append("%s: numéro c%s déjà utilisé par %s" % (label, match.group(1), numbers[match.group(1)]))
                numbers.setdefault(match.group(1), label)
            counts[split] += 1
            if split == "heldout":
                heldout_cases.append(case)
        stray = [p.name for p in folder.iterdir() if p.is_file() and p.suffix != ".json"]
        if stray:
            problems.append("fichiers non JSON dans %s/: %s" % (split, stray))

    if heldout_cases:
        canaux = {c.get("canal") for c in heldout_cases}
        types = {c.get("type") for c in heldout_cases}
        if len(canaux) < 2:
            problems.append("heldout: au moins 2 canaux différents attendus (obtenu %s)" % sorted(canaux))
        if len(types) < 2:
            problems.append("heldout: au moins 2 types différents attendus (obtenu %s)" % sorted(types))
    if args.expect_dev is not None and counts["dev"] != args.expect_dev:
        problems.append("dev: %d cas, %d attendus" % (counts["dev"], args.expect_dev))
    if args.expect_heldout is not None and counts["heldout"] != args.expect_heldout:
        problems.append("heldout: %d cas, %d attendus" % (counts["heldout"], args.expect_heldout))

    if problems:
        for problem in problems:
            print("ERREUR " + problem)
        print("ÉCHEC %d erreur(s)" % len(problems))
        return 1
    print("OK %d dev + %d heldout" % (counts["dev"], counts["heldout"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
