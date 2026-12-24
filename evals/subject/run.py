#!/usr/bin/env python3
"""Harnais d'évaluation de l'objet d'e-mail Suppernote, hors ligne par défaut.

Périmètre : l'**objet** d'un e-mail seulement. Les SMS sont hors sujet et comptés
comme non applicables, jamais comme FAIL. Aucun appel modèle n'est fait par
``--inventory`` ni par ``--self-check``.

    python3 evals/subject/run.py --inventory
    python3 evals/subject/run.py --self-check --split dev
    python3 evals/subject/run.py --measure --label m1 --producer-backend openrouter \
        --judge-backend hermes --max-cost-eur 1.0

Codes de sortie : 0 terminé, 1 fuite held-out, 2 configuration, 3 campagne incomplète
(rapport partiel écrit), 4 authentification / fournisseur refusé.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import re
import statistics
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

# --------------------------------------------------------------------------- erreurs


class FixtureError(ValueError):
    """Une fixture du corpus n'a pas la forme exigée par l'évaluation d'objet."""


class JudgeError(ValueError):
    """La réponse du juge n'est pas un JSON strict et exploitable."""


class LeakError(ValueError):
    """Du matériel envoyable à un modèle contient un sujet held-out."""


class BudgetError(ValueError):
    """Un appel potentiellement facturé dépasserait le plafond de campagne."""


class HeldoutBlocked(ValueError):
    """Le held-out n'est pas autorisé par un rapport dev complet et comparable."""


class AdapterError(RuntimeError):
    """Échec d'un appel modèle : erreur technique, jamais un FAIL de qualité."""

    def __init__(self, kind: str, message: str):
        super().__init__("%s: %s" % (kind, message))
        self.kind = kind
        self.message = message


# --------------------------------------------------------------------------- références


def extract_code_subject(fixture: dict) -> str:
    """Première ligne ``Objet : …`` dépouillée du seul préfixe, sans autre retouche."""
    if fixture.get("canal") != "email":
        raise FixtureError("l'extraction d'un objet de référence exige une fixture e-mail")
    reference = fixture.get("reference")
    if not isinstance(reference, str) or not reference:
        raise FixtureError("fixture e-mail sans référence : ligne 'Objet :' introuvable")
    first_line = reference.splitlines()[0] if reference.splitlines() else ""
    prefix = "Objet : "
    if not first_line.startswith(prefix):
        raise FixtureError("fixture e-mail sans objet sur la première ligne 'Objet :' attendue")
    return first_line[len(prefix) :]


# --------------------------------------------------------------------------- S1 format


def check_format(subject: str) -> dict:
    """S1 : une ligne non vide, <= 70 caractères, sans guillemets ni préfixe."""
    if not isinstance(subject, str):
        return {"status": "FAIL", "reason": "la sortie n'est pas du texte"}
    lines = subject.splitlines()
    line = lines[0] if lines else ""
    reasons = []
    if len(lines) != 1:
        reasons.append("une seule ligne est autorisée")
    if not line.strip():
        reasons.append("la ligne est vide")
    if len(line) > 70:
        reasons.append("plus de 70 caractères")
    if re.match(r"^\s*(?:objet|subject)\s*:", line, re.IGNORECASE):
        reasons.append("préfixe d'objet interdit")
    if any(char in line for char in ('"', "«", "»", "“", "”", "„", "‟")):
        reasons.append("guillemets interdits")
    return {
        "status": "FAIL" if reasons else "PASS",
        "reason": "; ".join(reasons) if reasons else "format conforme",
        "raw": subject,
    }


# --------------------------------------------------------------------------- vue privée

BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parents[1]
DEFAULT_CORPUS_DIR = REPO_ROOT / "evals" / "content" / "cases"
CONTENT_RUBRIC_PATH = REPO_ROOT / "evals" / "content" / "rubric.json"
SUBJECT_RUBRIC_PATH = BASE_DIR / "rubric.json"
PROMPT_PATH = BASE_DIR / "prompts" / "baseline.md"

# Clés dont la valeur est une coordonnée, un lien ou un identifiant technique.
# Comparaison par jetons de nom de champ (camelCase séparé) et non par sous-chaîne :
# « prenom_client » ne doit pas être masqué à cause du « lien » contenu dans « client ».
CONTACT_KEY_TOKENS = frozenset(
    {"email", "mail", "telephone", "tel", "phone", "e164", "adresse", "address"}
)
LINK_KEY_TOKENS = frozenset({"url", "lien", "link", "liens", "urls", "links"})
IDENTIFIER_KEY_TOKENS = frozenset({"id", "uuid", "token", "secret", "hash", "code"})
IDENTIFIER_KEY_EXACT = frozenset({"reference_complete"})
REPORT_DIR_NAMES = ("results", "reports")
EMAIL_RE = re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.I)
PHONE_RE = re.compile(
    r"(?<!\w)(?:\+33[ .-]?[1-9](?:[ .-]?\d{2}){4}|0[1-9](?:[ .-]?\d{2}){4})(?!\w)"
)
URL_RE = re.compile(r"https?://[^\s<>\"']+", re.I)
OPAQUE_ID_RE = re.compile(
    r"\b(?=[A-Za-z0-9_-]{12,}\b)(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]+\b"
)

COORD_MARKER = "[coordonnée masquée]"
ID_MARKER = "[identifiant masqué]"
LINK_MARKER = "[lien fourni]"
_RISKY_CACHE: list[str] = []


def _redact_text(value: str) -> str:
    """Masque coordonnées, URL et jetons opaques. Ne touche ni aux noms ni aux chiffres utiles."""
    value = URL_RE.sub(LINK_MARKER, value)
    value = EMAIL_RE.sub(COORD_MARKER, value)
    value = PHONE_RE.sub(COORD_MARKER, value)
    value = OPAQUE_ID_RE.sub(ID_MARKER, value)
    return value


def _key_tokens(key: str) -> set[str]:
    """Jetons d'un nom de champ : sépare le camelCase puis tout caractère non alphanumérique."""
    separated = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", str(key))
    return {token for token in re.split(r"[^A-Za-z0-9]+", separated.casefold()) if token}


def _sanitize_data_value(value, key: str = ""):
    tokens = _key_tokens(key)
    if tokens & CONTACT_KEY_TOKENS:
        return COORD_MARKER
    if str(key).casefold() in IDENTIFIER_KEY_EXACT or tokens & IDENTIFIER_KEY_TOKENS:
        return ID_MARKER
    if tokens & LINK_KEY_TOKENS:
        return LINK_MARKER
    if isinstance(value, dict):
        return {
            str(child_key): _sanitize_data_value(child, str(child_key))
            for child_key, child in value.items()
        }
    if isinstance(value, list):
        return [_sanitize_data_value(child, key) for child in value]
    if isinstance(value, str):
        return _redact_text(value)
    return value


def sanitize_brief_data(brief: str, data: dict) -> tuple[str, dict]:
    """Vue privée déterministe, identique pour les deux bras."""
    if not isinstance(brief, str) or not isinstance(data, dict):
        raise FixtureError("brief ou data de fixture invalide")
    return _redact_text(brief), _sanitize_data_value(data)


def sanitize_subject(subject: str) -> str:
    return _redact_text(subject)


# --------------------------------------------------------------------------- corpus


@dataclass(frozen=True)
class Fixture:
    case_id: str
    split: str
    canal: str
    brief: str
    data: dict
    code_subject: str | None
    source_path: str | None = None

    @property
    def applicable(self) -> bool:
        return self.canal == "email"


def load_corpus(split: str, corpus_dir: Path | None = None) -> list[Fixture]:
    if split not in ("dev", "heldout"):
        raise ValueError("split attendu : dev ou heldout")
    root = Path(corpus_dir) if corpus_dir is not None else DEFAULT_CORPUS_DIR
    split_dir = root / split
    if not split_dir.is_dir():
        raise FixtureError("répertoire de fixtures absent pour le split %s" % split)
    cases = []
    for path in sorted(split_dir.glob("*.json")):
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise FixtureError("fixture illisible: %s" % path.name) from error
        case_id = record.get("id")
        canal = record.get("canal")
        if not isinstance(case_id, str) or not case_id or record.get("split") != split:
            raise FixtureError("métadonnées de fixture invalides: %s" % path.name)
        if canal not in ("email", "sms"):
            raise FixtureError("canal de fixture invalide: %s" % path.name)
        brief, data = record.get("brief"), record.get("data")
        if not isinstance(brief, str) or not isinstance(data, dict):
            raise FixtureError("brief/data invalides: %s" % path.name)
        code_subject = extract_code_subject(record) if canal == "email" else None
        cases.append(Fixture(case_id, split, canal, brief, data, code_subject, str(path)))
    return cases


def inventory(cases: list[Fixture]) -> dict:
    applicable = [case for case in cases if case.applicable]
    excluded = [case for case in cases if not case.applicable]
    by_canal = {}
    for case in excluded:
        by_canal[case.canal] = by_canal.get(case.canal, 0) + 1
    return {
        "total": len(cases),
        "applicable": len(applicable),
        "non_applicable": len(excluded),
        "non_applicable_by_canal": by_canal,
        "applicable_ids": [case.case_id for case in applicable],
        "non_applicable_ids": [case.case_id for case in excluded],
    }


def find_cross_split_duplicates(
    dev: list[Fixture], heldout: list[Fixture]
) -> list[dict]:
    """Sujets held-out présents textuellement dans le matériel dev (ids seulement)."""
    def normalize(text: str) -> str:
        return "".join(char for char in _unaccent(text) if char.isalnum())

    dev_blobs = []
    for case in dev:
        dev_blobs.append((case.case_id + ":reference", case.code_subject or ""))
        dev_blobs.append((case.case_id + ":brief", case.brief))
        dev_blobs.append((case.case_id + ":data", json.dumps(case.data, ensure_ascii=False)))
    conflicts = []
    for case in heldout:
        if not case.applicable or not case.code_subject:
            continue
        subject = normalize(case.code_subject)
        if not subject:
            continue
        for label, blob in dev_blobs:
            if subject in normalize(blob):
                conflicts.append({"heldout_case": case.case_id, "dev_material": label})
                break
    return conflicts


def find_duplicate_subjects(cases: list[Fixture]) -> list[list[str]]:
    seen: dict[str, list[str]] = {}
    for case in cases:
        if case.applicable and case.code_subject:
            seen.setdefault(case.code_subject, []).append(case.case_id)
    return [ids for ids in seen.values() if len(ids) > 1]


# --------------------------------------------------------------------------- S2 chiffres


def _strip_accents(value: str) -> str:
    return "".join(
        char for char in unicodedata.normalize("NFKD", value) if not unicodedata.combining(char)
    )


def _unaccent(value: str) -> str:
    return _strip_accents(value).casefold()


def _leaf_values(value):
    if isinstance(value, dict):
        for child in value.values():
            yield from _leaf_values(child)
    elif isinstance(value, list):
        for child in value:
            yield from _leaf_values(child)
    else:
        yield value


MONTHS_FR = {
    "janvier": 1, "fevrier": 2, "mars": 3, "avril": 4, "mai": 5, "juin": 6,
    "juillet": 7, "aout": 8, "septembre": 9, "octobre": 10, "novembre": 11, "decembre": 12,
}
MONTH_PATTERN = "|".join(MONTHS_FR)
DATE_PATTERNS = (
    re.compile(r"(?<!\d)(?P<year>20\d{2})[-/.](?P<month>\d{1,2})[-/.](?P<day>\d{1,2})(?!\d)"),
    re.compile(r"(?<!\d)(?P<day>\d{1,2})[./-](?P<month>\d{1,2})[./-](?P<year>20\d{2})(?!\d)"),
    re.compile(
        r"(?<!\w)(?P<day>\d{1,2})\s+(?P<month_name>%s)\s+(?P<year>20\d{2})(?!\d)" % MONTH_PATTERN,
        re.I,
    ),
)
PARTIAL_DATE_RE = re.compile(r"(?<!\d)(?P<day>\d{1,2})[/-](?P<month>\d{1,2})(?![/-]|\d)")
NUMBER_RE = re.compile(
    r"(?<![\w])(?P<sign>[+-]?)(?P<number>(?:\d{1,3}(?:[ \u00a0\u202f.,]\d{3})+(?:,\d+)?|\d+(?:[,.]\d+)?))"
    r"(?![\w])"
)


def _parse_dates(scan_text: str) -> list[tuple[int, int, str | None]]:
    """Dates complètes reconnues, spans sur le texte fourni (déjà sans accents)."""
    matches, occupied = [], []
    for pattern in DATE_PATTERNS:
        for match in pattern.finditer(scan_text):
            if any(match.start() < end and match.end() > start for start, end in occupied):
                continue
            groups = match.groupdict()
            if groups.get("month_name"):
                month = MONTHS_FR.get(groups["month_name"].casefold())
            else:
                month = int(groups["month"])
            try:
                normalized = date(int(groups["year"]), month, int(groups["day"])).isoformat()
            except (TypeError, ValueError):
                normalized = None
            matches.append((match.start(), match.end(), normalized))
            occupied.append((match.start(), match.end()))
    return matches


def _mask_spans(text: str, spans: list[tuple[int, int]]) -> str:
    chars = list(text)
    for start, end in spans:
        chars[start:end] = " " * (end - start)
    return "".join(chars)


def _partial_dates(scan_text: str) -> set[str]:
    """Dates partielles réelles, hors fragments d'une date complète."""
    full = [(start, end) for start, end, _ in _parse_dates(scan_text)]
    remainder = _mask_spans(scan_text, full)
    found = set()
    for match in PARTIAL_DATE_RE.finditer(remainder):
        found.add("%s/%s" % (int(match.group("day")), int(match.group("month"))))
    return found


def _decimal_candidates(raw: str) -> set[Decimal]:
    compact = re.sub(r"[ \u00a0\u202f]", "", raw)
    if "," in compact and "." in compact:
        if compact.rfind(",") > compact.rfind("."):
            compact = compact.replace(".", "").replace(",", ".")
        else:
            compact = compact.replace(",", "")
    elif "," in compact:
        compact = compact.replace(",", ".")
    elif re.fullmatch(r"\d{1,3}(?:\.\d{3})+", compact):
        compact = compact.replace(".", "")
    try:
        return {Decimal(compact).normalize()}
    except InvalidOperation:
        return set()


def _number_values(scan_text: str) -> set[Decimal]:
    full = [(start, end) for start, end, _ in _parse_dates(scan_text)]
    remainder = _mask_spans(scan_text, full)
    values = set()
    for match in NUMBER_RE.finditer(remainder):
        for number in _decimal_candidates(match.group("number")):
            values.add(-number if match.group("sign") == "-" else number)
    return values


def check_numeric_fidelity(subject: str, data: dict) -> dict:
    """S2 : valeurs et dates complètes fournies par data (jamais le brief)."""
    allowed_numbers: set[Decimal] = set()
    allowed_dates: set[str] = set()
    allowed_partials: set[str] = set()
    for value in _leaf_values(data):
        if isinstance(value, bool) or value is None:
            continue
        if isinstance(value, (int, float, Decimal)):
            allowed_numbers.update(_decimal_candidates(str(value)))
            continue
        if not isinstance(value, str):
            continue
        scan = _strip_accents(value)
        for _start, _end, normalized in _parse_dates(scan):
            if normalized:
                allowed_dates.add(normalized)
        allowed_partials |= _partial_dates(scan)
        allowed_numbers |= _number_values(scan)
    scan = _strip_accents(subject)
    reasons = []
    for _start, _end, normalized in _parse_dates(scan):
        if normalized is None:
            reasons.append("date invalide")
        elif normalized not in allowed_dates:
            reasons.append("date absente ou recombinée par rapport à data")
    for token in _partial_dates(scan):
        if token not in allowed_partials:
            reasons.append("date partielle non fournie exactement dans data")
    for number in _number_values(scan):
        if number not in allowed_numbers:
            reasons.append("valeur numérique absente de data")
    return {
        "status": "FAIL" if reasons else "PASS",
        "reason": "; ".join(dict.fromkeys(reasons)) if reasons else "valeurs et dates conformes à data",
    }


# --------------------------------------------------------------------------- S3 promesses


def load_json(path: Path) -> dict:
    try:
        value = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise FixtureError("JSON de configuration illisible: %s" % Path(path).name) from error
    if not isinstance(value, dict):
        raise FixtureError("configuration JSON attendue comme objet: %s" % Path(path).name)
    return value


def load_subject_rubric() -> dict:
    return load_json(SUBJECT_RUBRIC_PATH)


def load_risky_claim_words() -> list[str]:
    if _RISKY_CACHE:
        return _RISKY_CACHE
    words = load_json(CONTENT_RUBRIC_PATH).get("risky_claim_words")
    if not isinstance(words, list) or not all(isinstance(word, str) for word in words):
        raise FixtureError("risky_claim_words absent ou invalide dans evals/content/rubric.json")
    _RISKY_CACHE.extend(words)
    return _RISKY_CACHE


def _normalize_claim_text(value: str) -> str:
    return re.sub(r"\s+", " ", _unaccent(value)).strip()


def _claim_occurs(term: str, text: str) -> bool:
    normalized_term = _normalize_claim_text(term)
    if not normalized_term:
        return False
    return re.search(
        r"(?<!\w)%s(?!\w)" % re.escape(normalized_term), _normalize_claim_text(text)
    ) is not None


def check_risky_claims(subject: str, data: dict, risky_claim_words: list[str]) -> dict:
    """S3 : proxy lexical, un terme à risque doit apparaître dans une valeur de data."""
    source_values = [value for value in _leaf_values(data) if isinstance(value, str)]
    unsupported = [
        term
        for term in risky_claim_words
        if _claim_occurs(term, subject)
        and not any(_claim_occurs(term, value) for value in source_values)
    ]
    return {
        "status": "FAIL" if unsupported else "PASS",
        "reason": "terme(s) à risque non sourcé(s) dans data: %s" % ", ".join(unsupported)
        if unsupported
        else "aucune promesse lexicale non sourcée détectée",
        "unsupported_terms": unsupported,
    }


# --------------------------------------------------------------------------- payloads


S4_ID = "S4_information_utile"
S5_ID = "S5_ton"
CRITERIA_IDS = ("S1_format", "S2_chiffres_fideles", "S3_aucune_promesse", S4_ID, S5_ID)
JUDGE_SYSTEM = (
    "Vous évaluez un objet d'e-mail. Ne devinez ni identité ni méthode de production. "
    "Répondez uniquement par un objet JSON valide, sans Markdown, avec exactement les clés "
    "S4_information_utile et S5_ton. Chaque valeur contient exactement verdict "
    "PASS ou FAIL et justification courte, de 240 caractères maximum. "
    "N'évaluez aucun autre critère et ne proposez pas de réécriture."
)


def build_generation_user(brief: str, data: dict) -> str:
    payload = {"brief": brief, "data": data}
    return json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def build_judge_user(subject: str, brief: str, data: dict, rubric: dict | None = None) -> str:
    rubric = rubric if rubric is not None else load_subject_rubric()
    descriptions = {
        item["id"]: item["description"]
        for item in rubric.get("criteria", [])
        if item.get("id") in (S4_ID, S5_ID)
    }
    if set(descriptions) != {S4_ID, S5_ID}:
        raise FixtureError("la rubric doit fournir S4_information_utile et S5_ton")
    payload = {"subject": subject, "brief": brief, "data": data, "criteria": descriptions}
    return json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def parse_judge_response(text: str) -> dict:
    if not isinstance(text, str):
        raise JudgeError("réponse du juge non textuelle")
    try:
        value = json.loads(text)
    except json.JSONDecodeError as error:
        raise JudgeError("JSON du juge invalide") from error
    if not isinstance(value, dict) or set(value) != {S4_ID, S5_ID}:
        raise JudgeError("le JSON du juge doit contenir exactement S4 et S5")
    parsed = {}
    for criterion in (S4_ID, S5_ID):
        item = value[criterion]
        if not isinstance(item, dict) or set(item) != {"verdict", "justification"}:
            raise JudgeError("forme de résultat invalide pour %s" % criterion)
        verdict, justification = item["verdict"], item["justification"]
        if verdict not in ("PASS", "FAIL"):
            raise JudgeError("verdict invalide pour %s" % criterion)
        if not isinstance(justification, str) or not justification.strip() or len(justification) > 240:
            raise JudgeError("justification invalide pour %s" % criterion)
        parsed[criterion] = {"status": verdict, "justification": _redact_text(justification)}
    return parsed


# --------------------------------------------------------------------------- anti-fuite


def check_no_leak(heldout_cases: list[Fixture], materials: dict[str, str]) -> None:
    """Bloque un sujet held-out présent, même court et entier, dans un matériel envoyé."""
    normalized = {
        label: "".join(char for char in _unaccent(text) if char.isalnum())
        for label, text in materials.items()
        if isinstance(text, str)
    }
    for case in heldout_cases:
        if not case.applicable or not case.code_subject:
            continue
        subject = "".join(char for char in _unaccent(case.code_subject) if char.isalnum())
        if not subject:
            raise LeakError("objet held-out vide pour le cas %s" % case.case_id)
        for label, content in normalized.items():
            if subject in content:
                raise LeakError("fuite held-out détectée pour %s dans %s" % (case.case_id, label))


def _is_report_path(path: Path, root: Path, excluded_roots: set[Path]) -> bool:
    """Vrai pour un rapport écrit par le harnais : jamais du matériel envoyable."""
    try:
        relative = path.relative_to(root)
    except ValueError:
        relative = None
    if relative is not None and any(part in REPORT_DIR_NAMES for part in relative.parts[:-1]):
        return True
    resolved = path.resolve()
    return any(resolved == excluded or excluded in resolved.parents for excluded in excluded_roots)


def static_materials(
    prompt_text: str | None = None,
    rubric: dict | None = None,
    exclude_dirs: tuple[Path, ...] = (),
    root: Path = BASE_DIR,
) -> dict[str, str]:
    """Tout le matériel statique scanné, sauf les répertoires de rapports.

    Un rapport (dev ou held-out) écrit dans ``results/`` ou ``reports/`` ne doit jamais
    être relu comme du matériel envoyable : il peut citer un objet held-out et
    déclencherait un faux ``LeakError`` au run suivant.
    """
    root = Path(root)
    excluded_roots = {Path(directory).resolve() for directory in exclude_dirs}
    materials = {}
    for path in sorted(root.rglob("*")):
        if not path.is_file() or "__pycache__" in path.parts:
            continue
        if _is_report_path(path, root, excluded_roots):
            continue
        try:
            materials[str(path.relative_to(root))] = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
    if prompt_text is not None:
        materials["<prompt>"] = prompt_text
    if rubric is not None:
        materials["<rubric>"] = json.dumps(rubric, ensure_ascii=False)
    return materials


def check_heldout_dev_overlap(dev: list[Fixture], heldout: list[Fixture]) -> None:
    conflicts = find_cross_split_duplicates(dev, heldout)
    if conflicts:
        detail = ", ".join(
            "%s≡%s" % (item["heldout_case"], item["dev_material"]) for item in conflicts
        )
        raise LeakError(
            "held-out non mesurable : sujet(s) déjà présent(s) dans dev (%s). "
            "Décision du lead requise ; rien n'a été appelé." % detail
        )


# --------------------------------------------------------------------------- budget

MAX_CAMPAIGN_EUR = 1.0
MIN_CALL_RESERVE_EUR = 0.01
COST_SAFETY_FACTOR = 5.0
USD_TO_EUR_CONSERVATIVE = 1.0
DEEPSEEK_INPUT_USD_PER_MILLION = 0.02
DEEPSEEK_OUTPUT_USD_PER_MILLION = 0.2
MAX_PROMPT_BYTES = 64000


class BudgetGuard:
    """Coupe-circuit pré-appel conservateur, en euros, sur les appels facturables."""

    def __init__(self, limit_eur: float = MAX_CAMPAIGN_EUR):
        if not isinstance(limit_eur, (int, float)) or limit_eur <= 0 or limit_eur > MAX_CAMPAIGN_EUR:
            raise BudgetError("le plafond doit être positif et inférieur ou égal à 1,00 €")
        self.limit_eur = float(limit_eur)
        self.committed_eur = 0.0
        self.observed_eur_total = 0.0
        self.highest_observed_call_eur = 0.0
        self.call_count = 0
        self.reserved_total_eur = 0.0

    def preflight_call(self, input_text: str, max_output_tokens: int) -> float:
        prompt_bytes = len(input_text.encode("utf-8"))
        if prompt_bytes > MAX_PROMPT_BYTES:
            raise BudgetError("taille du prompt au-delà de la borne de coût pré-appel")
        if max_output_tokens <= 0:
            raise BudgetError("max_output_tokens doit être positif")
        estimate_usd = (
            prompt_bytes * DEEPSEEK_INPUT_USD_PER_MILLION
            + max_output_tokens * DEEPSEEK_OUTPUT_USD_PER_MILLION
        ) / 1_000_000
        reservation = max(
            MIN_CALL_RESERVE_EUR,
            estimate_usd * USD_TO_EUR_CONSERVATIVE * COST_SAFETY_FACTOR,
            self.highest_observed_call_eur * COST_SAFETY_FACTOR,
        )
        if self.committed_eur + reservation > self.limit_eur + 1e-12:
            raise BudgetError(
                "appel arrêté avant envoi: le coût réservé dépasserait le plafond de campagne"
            )
        self.reserved_total_eur += reservation
        return reservation

    def record_call(self, reservation_eur: float, observed_usd: float | None = None) -> None:
        observed_eur = None
        if isinstance(observed_usd, (int, float)) and observed_usd >= 0:
            observed_eur = float(observed_usd) * USD_TO_EUR_CONSERVATIVE
            self.observed_eur_total += observed_eur
            self.highest_observed_call_eur = max(self.highest_observed_call_eur, observed_eur)
        # Coût absent ou appel en échec : la réservation entière reste engagée.
        self.committed_eur += max(float(reservation_eur), observed_eur or 0.0)
        self.call_count += 1

    def snapshot(self) -> dict:
        return {
            "ceiling_eur": self.limit_eur,
            "committed_conservative_eur": round(self.committed_eur, 8),
            "reserved_total_eur": round(self.reserved_total_eur, 8),
            "observed_openrouter_eur": round(self.observed_eur_total, 8),
            "highest_observed_call_eur": round(self.highest_observed_call_eur, 8),
            "potentially_billable_calls": self.call_count,
            "currency_conversion_usd_to_eur": USD_TO_EUR_CONSERVATIVE,
        }


REQUIRED_RUNS = 3
MAX_CONSECUTIVE_JUDGE_ERRORS = 3
JUDGE_FATAL_KINDS = ("auth", "fallback", "config")


def campaign_exit_code(kind: str) -> int:
    """Code de sortie d'un arrêt de campagne, aligné sur README.md."""
    if kind in ("auth", "fallback"):
        return 4
    if kind == "config":
        return 2
    return 3


def report_exit_code(report: dict) -> int:
    """0 si la campagne est complète, sinon le code de son arrêt ou 3 (incomplète)."""
    abort = report.get("abort")
    if abort:
        return int(abort["exit_code"])
    analysis = report.get("analysis") or {}
    expected = analysis.get("expected_pairs")
    if expected and analysis.get("complete_pairs") == expected:
        return 0
    return 3


def authorize_heldout(dev_report: dict, config_fingerprint: str, allow_heldout: bool = False) -> bool:
    if not allow_heldout:
        raise HeldoutBlocked("held-out bloqué par défaut; option explicite requise")
    if not isinstance(dev_report, dict) or dev_report.get("mode") != "live" or dev_report.get("split") != "dev":
        raise HeldoutBlocked("un rapport dev live est requis")
    if dev_report.get("campaign_complete") is not True:
        raise HeldoutBlocked("le rapport dev n'est pas complet")
    if dev_report.get("config_fingerprint") != config_fingerprint:
        raise HeldoutBlocked("configuration held-out différente du rapport dev")
    if dev_report.get("runs") != REQUIRED_RUNS:
        raise HeldoutBlocked(
            "un rapport dev de %d répétitions est requis (reçu %r)"
            % (REQUIRED_RUNS, dev_report.get("runs"))
        )
    applicable = (dev_report.get("inventory") or {}).get("applicable")
    expected_pairs = (dev_report.get("analysis") or {}).get("expected_pairs")
    required_pairs = REQUIRED_RUNS * applicable if isinstance(applicable, int) else None
    if required_pairs is None or expected_pairs != required_pairs:
        raise HeldoutBlocked(
            "le rapport dev doit tracer %r paires (%d répétitions × %r cas applicables), reçu %r"
            % (required_pairs, REQUIRED_RUNS, applicable, expected_pairs)
        )
    if (dev_report.get("analysis") or {}).get("signal_sufficient") is not True:
        raise HeldoutBlocked("signal dev insuffisant pour ouvrir le held-out")
    return True


# --------------------------------------------------------------------------- campagne


def _blind_arm(subject: str, brief: str, data: dict, rubric: dict, judge) -> dict:
    """Juge un bras avec le même prompt, sans identité de passe ni objet concurrent.

    ``judge`` est l'objet juge, distinct du producteur : seule sa méthode ``judge``
    est appelée, jamais une méthode du producteur.
    """
    try:
        response = judge.judge(JUDGE_SYSTEM, build_judge_user(subject, brief, data, rubric))
    except AdapterError as error:
        if error.kind in JUDGE_FATAL_KINDS:
            raise
        return {
            "global": "JUDGE_ERROR",
            "criteria": None,
            "error": _redact_text(error.message),
            "kind": error.kind,
        }
    try:
        parsed = parse_judge_response(response.get("text"))
    except JudgeError as error:
        return {
            "global": "JUDGE_ERROR",
            "criteria": None,
            "error": _redact_text(str(error)),
            "kind": "judge_parse",
        }
    criteria = {S4_ID: parsed[S4_ID]["status"], S5_ID: parsed[S5_ID]["status"]}
    global_pass = all(value == "PASS" for value in criteria.values())
    return {
        "global": "PASS" if global_pass else "FAIL",
        "criteria": criteria,
        "justifications": {key: parsed[key]["justification"] for key in parsed},
        "error": None,
        "kind": None,
    }


def execute_campaign(
    split: str,
    producer,
    *,
    judge,
    mode: str = "offline_test_only",
    max_cost_eur: float = MAX_CAMPAIGN_EUR,
    runs: int = 3,
    cases: list[Fixture] | None = None,
    prompt_text: str | None = None,
    rubric: dict | None = None,
    allow_heldout: bool = False,
    dev_report: dict | None = None,
    config_fingerprint: str | None = None,
    corpus_dir: Path | None = None,
    exclude_from_leak_scan: tuple[Path, ...] = (),
) -> dict:
    """Déroule les paires cas × répétition avec un producteur **et** un juge explicites.

    ``producer.generate`` écrit les objets, ``judge.judge`` les note : aucun rôle ne
    peut emprunter la méthode de l'autre, et le juge ne se déduit jamais du producteur.
    Seul le producteur peut être facturé, donc le budget ne couvre que lui ; le juge sur
    abonnement n'est pas compté. ``mode`` est estampillé dans le rapport.

    Une campagne interrompue (plafond, authentification, repli de modèle, trois erreurs
    consécutives) renvoie un **rapport partiel** : ``abort`` décrit l'arrêt et le code de
    sortie attendu. Ces arrêts ne lèvent pas, pour que le coût déjà engagé et les paires
    collectées soient toujours écrits.
    """
    if split not in ("dev", "heldout"):
        raise ValueError("split attendu : dev ou heldout")
    if mode not in ("offline_test_only", "live"):
        raise ValueError("mode attendu : offline_test_only ou live")
    if runs < 1:
        raise ValueError("runs doit être >= 1")
    if not isinstance(max_cost_eur, (int, float)) or max_cost_eur <= 0 or max_cost_eur > MAX_CAMPAIGN_EUR:
        raise BudgetError("le plafond doit être positif et inférieur ou égal à 1,00 €")
    if not callable(getattr(producer, "generate", None)):
        raise AdapterError("config", "le producteur doit exposer generate()")
    if not callable(getattr(judge, "judge", None)):
        raise AdapterError("config", "le juge doit exposer judge()")
    rubric = rubric if rubric is not None else load_subject_rubric()
    prompt_text = prompt_text if prompt_text is not None else PROMPT_PATH.read_text(encoding="utf-8")
    corpus = cases if cases is not None else load_corpus(split, corpus_dir)
    for case in corpus:
        if case.split != split:
            raise FixtureError("cas %s hors du split %s" % (case.case_id, split))

    if split == "heldout":
        authorize_heldout(dev_report, config_fingerprint, allow_heldout)
        check_heldout_dev_overlap(load_corpus("dev", corpus_dir), corpus)
    check_no_leak(
        load_corpus("heldout", corpus_dir),
        static_materials(prompt_text, rubric, exclude_from_leak_scan),
    )

    applicable = [case for case in corpus if case.applicable]
    billable = bool(getattr(producer, "billable", False))
    budget = BudgetGuard(max_cost_eur) if billable else None
    max_output_tokens = int(getattr(producer, "max_output_tokens", 256))
    pairs: list[dict] = []
    errors: list[dict] = []
    judge_errors: list[dict] = []
    consecutive_generation_errors = 0
    consecutive_judge_errors = 0
    abort: dict | None = None

    def note_judge_errors(case_id: str, replicate: int, arms: dict) -> None:
        """Compte les JUDGE_ERROR, jamais convertis en PASS/FAIL, et arrête après 3."""
        nonlocal consecutive_judge_errors
        for arm_name, arm in arms.items():
            if arm.get("global") != "JUDGE_ERROR":
                if arm.get("global") in ("PASS", "FAIL"):
                    consecutive_judge_errors = 0
                continue
            consecutive_judge_errors += 1
            judge_errors.append(
                {
                    "case_id": case_id,
                    "replicate": replicate,
                    "arm": arm_name,
                    "kind": arm.get("kind"),
                    "message": _redact_text(str(arm.get("error") or "")),
                }
            )
            if consecutive_judge_errors >= MAX_CONSECUTIVE_JUDGE_ERRORS:
                raise AdapterError(
                    "judge",
                    "%d erreurs de juge consécutives (dernière : %s) — campagne arrêtée"
                    % (consecutive_judge_errors, arm.get("error") or "sans message"),
                )

    try:
        for case in applicable:
            brief, data = sanitize_brief_data(case.brief, case.data)
            generation_user = build_generation_user(brief, data)
            reference_raw = case.code_subject or ""
            if sanitize_subject(reference_raw) != reference_raw:
                raise FixtureError(
                    "la référence de %s contient une donnée masquée par la vue privée : "
                    "S2 serait biaisé" % case.case_id
                )
            reservation = None
            if budget is not None:
                reservation = budget.preflight_call(generation_user, max_output_tokens)
            try:
                response = producer.generate(prompt_text, generation_user)
                generated_raw = response.get("text")
                if not isinstance(generated_raw, str) or not generated_raw.strip():
                    raise AdapterError("empty", "réponse vide du producteur")
                billed = response.get("billed_usd")
            except AdapterError as error:
                if budget is not None:
                    budget.record_call(reservation, None)
                if error.kind in ("auth", "fallback", "config"):
                    raise
                consecutive_generation_errors += 1
                errors.append(
                    {
                        "case_id": case.case_id,
                        "stage": "generation",
                        "kind": error.kind,
                        "message": _redact_text(error.message),
                    }
                )
                for replicate in range(1, runs + 1):
                    reference_arm = _score_reference(case, brief, data, rubric, judge)
                    pair = {
                        "case_id": case.case_id,
                        "replicate": replicate,
                        "complete": False,
                        "arms": {
                            "ref-code": reference_arm,
                            "genere": {
                                "global": None,
                                "criteria": None,
                                "subject": None,
                                "error": _redact_text(error.message),
                                "kind": error.kind,
                            },
                        },
                    }
                    pairs.append(pair)
                    note_judge_errors(case.case_id, replicate, pair["arms"])
                if consecutive_generation_errors >= 3:
                    raise AdapterError(
                        "provider",
                        "3 erreurs de génération consécutives (dernière : %s) — campagne arrêtée"
                        % error.message,
                    )
                continue
            consecutive_generation_errors = 0
            if budget is not None:
                budget.record_call(reservation, billed)
            generated_subject = sanitize_subject(generated_raw)
            for replicate in range(1, runs + 1):
                reference_arm = _score_reference(case, brief, data, rubric, judge)
                generated_arm = _blind_arm(generated_subject, brief, data, rubric, judge)
                generated_arm["subject"] = generated_subject
                generated_arm["subject_raw_sha256"] = hashlib.sha256(
                    generated_raw.encode("utf-8")
                ).hexdigest()
                generated_arm["criteria"] = _merge_deterministic(
                    generated_raw, data, generated_arm.get("criteria")
                )
                if generated_arm["criteria"] is not None:
                    generated_arm["global"] = _global(generated_arm["criteria"])
                pair = {
                    "case_id": case.case_id,
                    "replicate": replicate,
                    "complete": _is_complete(reference_arm) and _is_complete(generated_arm),
                    "arms": {"ref-code": reference_arm, "genere": generated_arm},
                }
                pairs.append(pair)
                note_judge_errors(case.case_id, replicate, pair["arms"])
    except BudgetError as error:
        abort = {"kind": "budget", "message": _redact_text(str(error)), "exit_code": 3}
    except AdapterError as error:
        abort = {
            "kind": error.kind,
            "message": _redact_text(error.message),
            "exit_code": campaign_exit_code(error.kind),
        }

    inventory_data = inventory(corpus)
    result = {
        "mode": mode,
        "split": split,
        "runs": runs,
        "judge": getattr(judge, "model", None),
        "abort": abort,
        "campaign_complete": False,
        "config_fingerprint": config_fingerprint,
        "inventory": inventory_data,
        "exclusions": {
            "canal_sms": inventory_data["non_applicable_by_canal"].get("sms", 0),
            "reason": "objet d'e-mail uniquement ; un SMS n'est ni généré ni jugé, et n'est pas un FAIL",
        },
        "criteria": list(CRITERIA_IDS),
        "results": {
            "pairs": pairs,
            "errors": errors,
            "errors_total": len(errors),
            "judge_errors": judge_errors,
            "judge_errors_total": len(judge_errors),
        },
        "cost": {
            "budget": budget.snapshot() if budget else None,
            "note": "test hors réseau" if mode == "offline_test_only" else "campagne live",
        },
        "provenance": {
            "prompt_sha256": hashlib.sha256(prompt_text.encode("utf-8")).hexdigest(),
            "rubric_sha256": hashlib.sha256(
                json.dumps(rubric, ensure_ascii=False, sort_keys=True).encode("utf-8")
            ).hexdigest(),
            "case_files_sha256": {
                case.case_id: hashlib.sha256(
                    Path(case.source_path).read_bytes() if case.source_path else b""
                ).hexdigest()
                for case in corpus
                if case.source_path
            },
            "privacy_view": "coordonnées, identifiants et liens masqués ; même vue dans les deux bras",
        },
    }
    result["analysis"] = analyze_pairs(pairs, expected_pairs=len(applicable) * runs)
    result["campaign_complete"] = abort is None and (
        result["analysis"]["complete_pairs"] == result["analysis"]["expected_pairs"]
    )
    return result


def _merge_deterministic(raw_subject: str, data: dict, judged: dict | None) -> dict | None:
    """Les cinq critères, ou ``None`` si le juge n'a rien fourni d'exploitable.

    ``None`` n'est jamais converti en objet partiel : un ``JUDGE_ERROR`` reste un
    ``JUDGE_ERROR`` et la paire sort des dénominateurs.
    """
    if judged is None:
        return None
    criteria = dict(judged)
    criteria["S1_format"] = check_format(raw_subject)["status"]
    criteria["S2_chiffres_fideles"] = check_numeric_fidelity(raw_subject, data)["status"]
    criteria["S3_aucune_promesse"] = check_risky_claims(
        raw_subject, data, load_risky_claim_words()
    )["status"]
    return criteria


def _global(criteria: dict | None) -> str | None:
    """PASS seulement si les cinq critères sont connus et PASS ; sinon ``None``."""
    if not isinstance(criteria, dict) or set(criteria) != set(CRITERIA_IDS):
        return None
    if any(value not in ("PASS", "FAIL") for value in criteria.values()):
        return None
    return "PASS" if all(value == "PASS" for value in criteria.values()) else "FAIL"


def _is_complete(arm: dict) -> bool:
    criteria = arm.get("criteria")
    return (
        arm.get("global") in ("PASS", "FAIL")
        and isinstance(criteria, dict)
        and set(criteria) == set(CRITERIA_IDS)
    )


def _score_reference(case: Fixture, brief: str, data: dict, rubric: dict, judge) -> dict:
    if not case.code_subject:
        raise FixtureError("cas e-mail sans objet de référence : %s" % case.case_id)
    reference = case.code_subject
    arm = _blind_arm(reference, brief, data, rubric, judge)
    arm["criteria"] = _merge_deterministic(reference, data, arm.get("criteria"))
    if arm["criteria"] is not None:
        arm["global"] = _global(arm["criteria"])
    arm["subject"] = sanitize_subject(reference)
    return arm


# --------------------------------------------------------------------------- analyse

BOOTSTRAP_SEED = 20261206
BOOTSTRAP_RESAMPLES = 10000
MIN_MEASURABLE_DELTA_POINTS = 10


def _rate(pairs: list[dict], arm: str) -> float | None:
    values = [
        1 if pair["arms"][arm]["global"] == "PASS" else 0
        for pair in pairs
        if pair["arms"][arm]["global"] in ("PASS", "FAIL")
    ]
    return sum(values) / len(values) if values else None


def _delta_points(pairs: list[dict]) -> float | None:
    code, model = _rate(pairs, "ref-code"), _rate(pairs, "genere")
    if code is None or model is None:
        return None
    return round((model - code) * 100, 2)


def _percentile(sorted_values: list[float], ratio: float) -> float:
    if not sorted_values:
        return 0.0
    index = int(ratio * (len(sorted_values) - 1))
    return sorted_values[index]


def _criterion_totals(pairs: list[dict], arm: str) -> dict:
    totals = {}
    for criterion in CRITERIA_IDS:
        passed = 0
        total = 0
        for pair in pairs:
            status = (pair["arms"].get(arm, {}).get("criteria") or {}).get(criterion)
            if status in ("PASS", "FAIL"):
                total += 1
                passed += 1 if status == "PASS" else 0
        totals[criterion] = {
            "pass": passed,
            "total": total,
            "rate": round(passed / total, 4) if total else None,
        }
    return totals


def criteria_pass_rate(pairs: list[dict]) -> dict:
    """Taux par critère et par bras, sur les seules paires complètes."""
    rates = {}
    for arm in ("ref-code", "genere"):
        totals = _criterion_totals(pairs, arm)
        passed = sum(1 for pair in pairs if pair["arms"][arm].get("global") == "PASS")
        totals["global"] = {
            "pass": passed,
            "total": len(pairs),
            "rate": round(passed / len(pairs), 4) if pairs else None,
        }
        rates[arm] = totals
    return rates


def analyze_pairs(
    pairs: list[dict],
    expected_pairs: int,
    seed: int = BOOTSTRAP_SEED,
    resamples: int = BOOTSTRAP_RESAMPLES,
    min_delta_points: int = MIN_MEASURABLE_DELTA_POINTS,
) -> dict:
    complete = [pair for pair in pairs if pair.get("complete")]
    by_case: dict[str, list[dict]] = {}
    for pair in complete:
        by_case.setdefault(pair["case_id"], []).append(pair)

    per_run = []
    for replicate in sorted({pair["replicate"] for pair in complete}):
        delta = _delta_points([pair for pair in complete if pair["replicate"] == replicate])
        if delta is not None:
            per_run.append(delta)
    mean_delta = round(statistics.fmean(per_run), 2) if per_run else None
    stddev = round(statistics.pstdev(per_run), 2) if len(per_run) > 1 else 0.0

    flips = {"code_pass_model_fail": 0, "model_pass_code_fail": 0}
    for pair in complete:
        code, model = pair["arms"]["ref-code"]["global"], pair["arms"]["genere"]["global"]
        if code == "PASS" and model == "FAIL":
            flips["code_pass_model_fail"] += 1
        elif code == "FAIL" and model == "PASS":
            flips["model_pass_code_fail"] += 1

    rng = random.Random(seed)
    case_ids = sorted(by_case)
    bootstrap = []
    units = sum(len(by_case[case_id]) for case_id in case_ids)
    for _ in range(resamples):
        draw = [case_ids[rng.randrange(len(case_ids))] for _ in case_ids] if case_ids else []
        numerator = denominator = 0
        for case_id in draw:
            for pair in by_case[case_id]:
                denominator += 1
                numerator += (1 if pair["arms"]["genere"]["global"] == "PASS" else 0) - (
                    1 if pair["arms"]["ref-code"]["global"] == "PASS" else 0
                )
        bootstrap.append(numerator / denominator * 100 if denominator else 0.0)
    bootstrap.sort()
    ci = [_percentile(bootstrap, 0.025), _percentile(bootstrap, 0.975)] if complete else None
    excludes_zero = bool(ci and (ci[0] > 0 or ci[1] < 0))
    measurable = mean_delta is not None and abs(mean_delta) >= min_delta_points
    all_pairs = len(complete) == expected_pairs and expected_pairs > 0

    if not all_pairs:
        verdict = "insufficient_data"
    elif not measurable:
        verdict = "no_measurable_difference"
    elif excludes_zero and mean_delta > 0:
        verdict = "difference_favouring_model"
    elif excludes_zero and mean_delta < 0:
        verdict = "difference_favouring_code"
    else:
        verdict = "uncertain"

    return {
        "complete_pairs": len(complete),
        "expected_pairs": expected_pairs,
        "skipped_pairs": len(pairs) - len(complete),
        "units_cases_all_replicates": units,
        "pass_rate": {
            "ref-code": round(_rate(complete, "ref-code") or 0.0, 4),
            "genere": round(_rate(complete, "genere") or 0.0, 4),
        },
        "criteria_pass_rate": criteria_pass_rate(complete),
        "criteria_required": list(CRITERIA_IDS),
        "delta_points": mean_delta,
        "run_deltas_points": per_run,
        "run_delta_stddev_points": stddev,
        "flips": flips,
        "ci95_points": [round(ci[0], 2), round(ci[1], 2)] if ci else None,
        "ci_excludes_zero": excludes_zero,
        "minimum_measurable_difference_points": min_delta_points,
        "measurable": measurable,
        "bootstrap": {
            "unit": "cas (répétitions non indépendantes)",
            "resamples": resamples,
            "seed": seed,
            "method": "percentile 95 %",
        },
        "signal_sufficient": all_pairs and measurable and excludes_zero,
        "verdict": verdict,
        "verdict_allowed": all_pairs,
    }


# --------------------------------------------------------------------------- adaptateurs


OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
HERMES_ISOLATION_FLAGS = ["--ignore-user-config", "--ignore-rules", "--safe-mode", "-t", ""]
SCRUBBED_ENV = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "OPENROUTER_API_KEY")


def build_openrouter_payload(model: str, system: str, user: str, max_output_tokens: int) -> dict:
    messages = []
    if system:
        messages.append({"role": "system", "content": system.strip()})
    messages.append({"role": "user", "content": user})
    return {
        "model": model,
        "messages": messages,
        "max_tokens": int(max_output_tokens),
        "usage": {"include": True},
    }


def build_hermes_command(model: str, provider: str, prompt: str, usage_file: str) -> list[str]:
    if prompt.startswith("-"):
        prompt = "\u200b" + prompt
    return [
        "hermes", "-z", prompt, "-m", model, "--provider", provider, "--usage-file", usage_file,
    ] + HERMES_ISOLATION_FLAGS


def _clean_env() -> dict:
    env = dict(os.environ)
    for name in SCRUBBED_ENV:
        env.pop(name, None)
    return env


def http_post_json(url: str, payload: dict, headers: dict, timeout_s: int):
    """Point d'injection des tests : aucun réseau dans les tests."""
    request = urllib.request.Request(
        url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST"
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout_s) as response:
            return int(response.status), response.read().decode("utf-8", "replace"), dict(response.headers)
    except urllib.error.HTTPError as error:
        return int(error.code), (error.read() or b"").decode("utf-8", "replace"), dict(error.headers or {})


def _run_process(command: list[str], input_text: str | None, env: dict, cwd: str, timeout_s: int):
    """Point d'injection des tests : aucun sous-processus réel dans les tests."""
    return subprocess.run(
        command, input=input_text, capture_output=True, text=True, env=env, cwd=cwd, timeout=timeout_s
    )


def openrouter_key() -> str:
    key = (os.environ.get("OPENROUTER_API_KEY") or "").strip()
    if key:
        return key
    path = os.path.expanduser("~/.hermes/.env")
    try:
        for line in Path(path).read_text(encoding="utf-8").splitlines():
            if line.strip().startswith("OPENROUTER_API_KEY="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    except OSError:
        pass
    raise AdapterError("auth", "OPENROUTER_API_KEY absente (environnement et ~/.hermes/.env)")


class OpenRouterProducer:
    """Producteur DeepSeek sur OpenRouter : facturé au token, jamais un défaut."""

    billable = True

    def __init__(self, model: str, max_output_tokens: int = 2048, timeout_s: int = 120):
        # Modèle de raisonnement : les jetons de raisonnement comptent dans max_tokens.
        # Mesuré en réel le 2026-12-07 : à 512, `content` revient vide avec
        # finish_reason=length (AdapterError "empty") avant d'écrire quoi que ce soit.
        self.model = model
        self.max_output_tokens = int(max_output_tokens)
        self.timeout_s = timeout_s

    def generate(self, system: str, user: str) -> dict:
        payload = build_openrouter_payload(self.model, system, user, self.max_output_tokens)
        headers = {
            "Authorization": "Bearer " + openrouter_key(),
            "Content-Type": "application/json",
            "HTTP-Referer": "https://suppernote.com",
            "X-Title": "suppernote-subject-evals",
        }
        try:
            status, body, _headers = http_post_json(OPENROUTER_URL, payload, headers, self.timeout_s)
        except Exception as error:  # réseau, DNS, socket
            raise AdapterError("timeout", str(error)[:200]) from error
        try:
            data = json.loads(body)
        except ValueError as error:
            raise AdapterError("protocol", "réponse non JSON (HTTP %s)" % status) from error
        if status in (401, 403):
            raise AdapterError("auth", "HTTP %s" % status)
        if status >= 400 or data.get("error"):
            raise AdapterError("provider", json.dumps(data.get("error"), ensure_ascii=False)[:200])
        choices = data.get("choices") or []
        message = (choices[0].get("message") if choices else {}) or {}
        text = message.get("content") or ""
        if not text.strip():
            raise AdapterError("empty", "content vide (finish_reason=%s)" % (choices[0].get("finish_reason") if choices else "?"))
        usage = data.get("usage") or {}
        served = str(data.get("model") or "")
        if served and served.split("/")[-1].lower() != self.model.split("/")[-1].lower():
            raise AdapterError("fallback", "demandé %s, servi par %s" % (self.model, served))
        cost = usage.get("cost")
        return {"text": text, "billed_usd": cost if isinstance(cost, (int, float)) else None}


class HermesJudge:
    """Juge sur abonnement ChatGPT/Codex via la CLI Hermes : 0 € à l'appel."""

    billable = False
    max_output_tokens = 0

    def __init__(self, model: str = "gpt-6.1-terra", provider: str = "openai-codex", timeout_s: int = 180):
        self.model = model
        self.provider = provider
        self.timeout_s = timeout_s

    def judge(self, system: str, user: str) -> dict:
        prompt = "[CONSIGNES]\n%s\n[/CONSIGNES]\n\n%s" % (system.strip(), user)
        with tempfile.TemporaryDirectory(prefix="subject-evals-") as tmp:
            usage_file = os.path.join(tmp, "usage.json")
            try:
                proc = _run_process(
                    build_hermes_command(self.model, self.provider, prompt, usage_file),
                    None, _clean_env(), tmp, self.timeout_s,
                )
            except subprocess.TimeoutExpired as error:
                raise AdapterError("timeout", "hermes > %ss" % self.timeout_s) from error
            usage = {}
            if os.path.exists(usage_file):
                try:
                    usage = json.loads(Path(usage_file).read_text(encoding="utf-8"))
                except ValueError:
                    usage = {}
        combined = "%s\n%s" % (proc.stdout or "", proc.stderr or "")
        if proc.returncode != 0 or not usage or usage.get("failed"):
            raise AdapterError("provider", combined.strip()[-300:] or "échec sans message")
        served = str(usage.get("model") or "")
        if served and served.split("/")[-1].lower() != self.model.split("/")[-1].lower():
            raise AdapterError("fallback", "demandé %s, servi par %s" % (self.model, served))
        return {"text": (proc.stdout or "").strip(), "billed_usd": None}


# --------------------------------------------------------------------------- rapport


def _format_rate(entry: dict | None) -> str:
    if not entry or not entry.get("total"):
        return "n/a"
    return "%d/%d (%.1f %%)" % (entry["pass"], entry["total"], (entry["rate"] or 0.0) * 100)


VERDICT_LABELS = {
    "insufficient_data": "données insuffisantes — campagne incomplète, aucun verdict",
    "no_measurable_difference": "pas de différence mesurable",
    "difference_favouring_model": "écart établi en faveur du modèle",
    "difference_favouring_code": "écart établi en faveur du code",
    "uncertain": "Δ au-dessus du seuil mais IC 95 % incluant zéro : écart non établi",
}


def _criterion_deltas(analysis: dict) -> dict:
    """Δ modèle−code en points par critère, sur les paires complètes uniquement."""
    deltas = {}
    for criterion in list(CRITERIA_IDS) + ["global"]:
        code = analysis["criteria_pass_rate"]["ref-code"].get(criterion) or {}
        model = analysis["criteria_pass_rate"]["genere"].get(criterion) or {}
        if not code.get("total") or not model.get("total"):
            continue
        deltas[criterion] = round(((model.get("rate") or 0.0) - (code.get("rate") or 0.0)) * 100, 1)
    return deltas


def _verdict_section(analysis: dict) -> list[str]:
    deltas = _criterion_deltas(analysis)
    better = [name for name, value in deltas.items() if value > 0]
    worse = [name for name, value in deltas.items() if value < 0]
    same = [name for name, value in deltas.items() if value == 0]

    def listing(names):
        return ", ".join("`%s` (%+.1f pt)" % (name, deltas[name]) for name in names) or "aucun"

    return [
        "",
        "## Verdict",
        "",
        "- Verdict : **%s**." % VERDICT_LABELS.get(analysis["verdict"], analysis["verdict"]),
        "- Seuil de conclusion : %d points **et** IC 95 %% excluant zéro (bootstrap apparié par cas)."
        % analysis["minimum_measurable_difference_points"],
        "- Modèle mieux que le code : %s." % listing(better),
        "- Code mieux que le modèle : %s." % listing(worse),
        "- Identiques : %s." % (", ".join("`%s`" % name for name in same) or "aucun"),
        "- Base : %d paire(s) complète(s) sur %d attendues ; les répétitions d'un même cas ne sont "
        "pas des observations indépendantes." % (analysis["complete_pairs"], analysis["expected_pairs"]),
    ]


def render_report_md(report: dict) -> str:
    analysis = report["analysis"]
    inventory_data = report["inventory"]
    lines = [
        "# Évaluation de l'objet d'e-mail — %s" % report["split"],
        "",
        "- Mode : `%s`%s" % (
            report["mode"],
            " (test hors réseau, **aucune mesure réelle**)" if report["mode"] == "offline_test_only" else "",
        ),
        "- Répétitions par cas et par bras : %d (attendu : %d)"
        % (report["runs"], REQUIRED_RUNS),
        "- Campagne complète : %s"
        % ("oui" if report["campaign_complete"] else "**non — rapport partiel**"),
        "- Applicables : %d · non applicables : %d (%s)"
        % (
            inventory_data["applicable"],
            inventory_data["non_applicable"],
            ", ".join("%s %d" % item for item in sorted(inventory_data["non_applicable_by_canal"].items())) or "aucun",
        ),
        "- Exclusions : %s" % report["exclusions"]["reason"],
    ]
    if report.get("abort"):
        lines.append(
            "- Campagne arrêtée : `%s` — %s (code de sortie %d)"
            % (report["abort"]["kind"], report["abort"]["message"], report["abort"]["exit_code"])
        )
    if report["results"].get("judge_errors_total"):
        lines.append(
            "- Erreurs de juge (`JUDGE_ERROR`, hors taux de qualité) : %d · paires incomplètes : %d"
            % (report["results"]["judge_errors_total"], analysis["skipped_pairs"])
        )
    lines += [
        "",
        "## Dénominateurs et résultats",
        "",
        "| Bras | PASS | Taux |",
        "| --- | --- | --- |",
        "| ref-code | %s | %s |"
        % (
            analysis["pass_rate"]["ref-code"],
            "%.1f %%" % (analysis["pass_rate"]["ref-code"] * 100),
        ),
        "| genere | %s | %s |"
        % (analysis["pass_rate"]["genere"], "%.1f %%" % (analysis["pass_rate"]["genere"] * 100)),
        "",
        "- Paires complètes : %d / %d (ignorées : %d)"
        % (analysis["complete_pairs"], analysis["expected_pairs"], analysis["skipped_pairs"]),
        "- Δ modèle−code : %s point(s)" % analysis["delta_points"],
        "- Δ par répétition : %s · écart-type : %s"
        % (analysis["run_deltas_points"], analysis["run_delta_stddev_points"]),
        "- Flips : code PASS→modèle FAIL %d · code FAIL→modèle PASS %d"
        % (analysis["flips"]["code_pass_model_fail"], analysis["flips"]["model_pass_code_fail"]),
        "- IC 95 %% (bootstrap apparié par cas, graine %s) : %s"
        % (analysis["bootstrap"]["seed"], analysis["ci95_points"]),
        "- Différence minimale mesurable : %s points · verdict : `%s`"
        % (analysis["minimum_measurable_difference_points"], analysis["verdict"]),
        "",
        "## Résultats par critère (paires complètes uniquement)",
        "",
        "| Critère | ref-code | genere |",
        "| --- | --- | --- |",
    ]
    for criterion in CRITERIA_IDS:
        lines.append(
            "| `%s` | %s | %s |"
            % (
                criterion,
                _format_rate(analysis["criteria_pass_rate"]["ref-code"].get(criterion)),
                _format_rate(analysis["criteria_pass_rate"]["genere"].get(criterion)),
            )
        )
    lines.append(
        "| `global` (5/5 critères) | %s | %s |"
        % (
            _format_rate(analysis["criteria_pass_rate"]["ref-code"].get("global")),
            _format_rate(analysis["criteria_pass_rate"]["genere"].get("global")),
        )
    )
    lines += _verdict_section(analysis)
    lines += [
        "",
        "## Coût et provenance",
        "",
        "- Coût : %s" % report["cost"]["note"],
    ]
    if report["cost"].get("budget"):
        budget = report["cost"]["budget"]
        lines.append(
            "- Budget : plafond %.2f € · engagé (conservateur) %.4f € · observé OpenRouter %.4f € · appels facturables %d"
            % (
                budget["ceiling_eur"],
                budget["committed_conservative_eur"],
                budget["observed_openrouter_eur"],
                budget["potentially_billable_calls"],
            )
        )
    lines += [
        "- Prompt sha256 `%s` · rubric sha256 `%s`"
        % (report["provenance"]["prompt_sha256"][:16], report["provenance"]["rubric_sha256"][:16]),
        "- Vue privée : %s" % report["provenance"]["privacy_view"],
        "",
        "## Limites",
        "",
        "- Aucune conclusion sur le taux d'ouverture : ce harnais ne mesure pas les ouvertures.",
        "- Le SMS est hors périmètre et compté comme non applicable, jamais comme FAIL.",
        "- Une erreur de juge est `JUDGE_ERROR`, jamais PASS/FAIL : la paire sort des dénominateurs ; trois erreurs consécutives arrêtent la campagne.",
        "- Les répétitions de jugement ne sont pas indépendantes : le bootstrap rééchantillonne les cas.",
        "- Taille du corpus : %d e-mails applicables sur ce split (comportement du filtre, pas une validation de puissance)."
        % report["inventory"]["applicable"],
        "",
    ]
    return "\n".join(lines)


def write_report(report: dict, out_dir: Path, label: str) -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    json_path = out_dir / ("%s-%s.json" % (label, stamp))
    md_path = out_dir / ("%s-%s.report.md" % (label, stamp))
    json_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    md_path.write_text(render_report_md(report), encoding="utf-8")
    return json_path, md_path


# --------------------------------------------------------------------------- CLI


def config_fingerprint(prompt_text: str, rubric: dict, producer=None, judge=None) -> str:
    payload = {
        "prompt": prompt_text,
        "rubric": rubric,
        "producer": getattr(producer, "model", None) and {
            "model": producer.model,
            "backend": type(producer).__name__,
        },
        "judge": getattr(judge, "model", None) and {"model": judge.model, "backend": type(judge).__name__},
    }
    return hashlib.sha256(
        json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()


def _print_inventory(split: str, corpus_dir: Path | None = None) -> int:
    try:
        cases = load_corpus(split, corpus_dir)
    except FixtureError as error:
        print("inventaire impossible : %s" % error, file=sys.stderr)
        return 2
    data = inventory(cases)
    print(
        "%s=%d applicables/%d non applicables (total %d)"
        % (split, data["applicable"], data["non_applicable"], data["total"])
    )
    for canal, count in sorted(data["non_applicable_by_canal"].items()):
        print("  non applicables %s : %d" % (canal, count))
    if split == "dev":
        duplicates = find_duplicate_subjects(cases)
        print("  références dupliquées en dev : %d" % len(duplicates))
        try:
            conflicts = find_cross_split_duplicates(cases, load_corpus("heldout", corpus_dir))
        except FixtureError:
            conflicts = []
        print("  conflits inter-splits (sujet held-out présent en dev) : %d" % len(conflicts))
        for item in conflicts:
            print("    %s ≡ %s" % (item["heldout_case"], item["dev_material"]))
    return 0


def _self_check(split: str, corpus_dir: Path | None = None) -> int:
    """Contrôle hors ligne : S1-S3 sur les références, vue privée, anti-fuite."""
    rubric = load_subject_rubric()
    prompt_text = PROMPT_PATH.read_text(encoding="utf-8")
    try:
        cases = load_corpus(split, corpus_dir)
        check_no_leak(load_corpus("heldout", corpus_dir), static_materials(prompt_text, rubric))
        if split == "heldout":
            check_heldout_dev_overlap(load_corpus("dev", corpus_dir), cases)
    except (FixtureError, LeakError) as error:
        print("auto-contrôle : %s" % error, file=sys.stderr)
        return 1
    failures = 0
    for case in cases:
        if not case.applicable:
            continue
        reference = sanitize_subject(case.code_subject or "")
        brief, data = sanitize_brief_data(case.brief, case.data)
        results = {
            "S1_format": check_format(reference),
            "S2_chiffres_fideles": check_numeric_fidelity(reference, data),
            "S3_aucune_promesse": check_risky_claims(reference, data, load_risky_claim_words()),
        }
        failed = [name for name, result in results.items() if result["status"] == "FAIL"]
        failures += len(failed)
        print(
            "  %-42s %s%s"
            % (case.case_id, "PASS" if not failed else "FAIL " + ",".join(failed),
               "" if not failed else " — " + "; ".join(results[name]["reason"] for name in failed))
        )
    print("auto-contrôle %s : %d référence(s) e-mail, %d échec(s) déterministe(s)" % (split, sum(c.applicable for c in cases), failures))
    return 0 if failures == 0 else 1


def _build_adapter(role: str, backend: str, model: str | None):
    if role == "producer" and backend == "openrouter":
        return OpenRouterProducer(model or "deepseek/deepseek-v4.1-flash-1017")
    if role == "judge" and backend == "hermes":
        return HermesJudge(model or "gpt-6.1-terra")
    raise AdapterError("config", "couple %s/%s non câblé" % (role, backend))


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="Évaluation de l'objet d'e-mail Suppernote (hors ligne par défaut)")
    parser.add_argument("--inventory", action="store_true", help="compte les cas applicables, sans aucun appel")
    parser.add_argument("--self-check", action="store_true", help="S1-S3 sur les références + anti-fuite, sans appel")
    parser.add_argument("--measure", action="store_true", help="campagne live (appels modèles)")
    parser.add_argument("--split", choices=["dev", "heldout"], default="dev")
    parser.add_argument("--runs", type=int, default=3, help="répétitions de jugement par cas et par bras")
    parser.add_argument("--label", default="subject")
    parser.add_argument("--producer-backend", choices=["openrouter"], default="openrouter")
    parser.add_argument("--judge-backend", choices=["hermes"], default="hermes")
    parser.add_argument("--producer", default="deepseek/deepseek-v4.1-flash-1017")
    parser.add_argument("--judge", default="gpt-6.1-terra")
    parser.add_argument("--max-cost-eur", type=float, default=MAX_CAMPAIGN_EUR)
    parser.add_argument("--allow-heldout", action="store_true")
    parser.add_argument("--dev-report")
    parser.add_argument("--out-dir", default=str(BASE_DIR / "reports"))
    parser.add_argument("--corpus-dir")
    return parser.parse_args(list(sys.argv[1:] if argv is None else argv))


def main(argv=None) -> int:
    args = parse_args(argv)
    corpus_dir = Path(args.corpus_dir) if args.corpus_dir else None
    if args.inventory:
        return _print_inventory(args.split, corpus_dir)
    if args.self_check:
        return _self_check(args.split, corpus_dir)
    if not args.measure:
        print("choisir --inventory, --self-check ou --measure", file=sys.stderr)
        return 2
    if args.runs < 1:
        print(
            "configuration : --runs doit être >= 1 (reçu %d)" % args.runs,
            file=sys.stderr,
        )
        return 2
    if not 0 < args.max_cost_eur <= MAX_CAMPAIGN_EUR:
        print(
            "configuration : le plafond doit être positif et inférieur ou égal à 1,00 €",
            file=sys.stderr,
        )
        return 2
    try:
        producer = _build_adapter("producer", args.producer_backend, args.producer)
        judge = _build_adapter("judge", args.judge_backend, args.judge)
    except AdapterError as error:
        print("configuration : %s" % error, file=sys.stderr)
        return 2
    rubric = load_subject_rubric()
    prompt_text = PROMPT_PATH.read_text(encoding="utf-8")
    fingerprint = config_fingerprint(prompt_text, rubric, producer, judge)
    dev_report = None
    if args.dev_report:
        try:
            dev_report = load_json(Path(args.dev_report))
        except FixtureError as error:
            print("rapport dev : %s" % error, file=sys.stderr)
            return 2
    if args.runs != REQUIRED_RUNS:
        print(
            "avertissement : %d répétition(s) au lieu de %d ; ce rapport ne pourra pas "
            "autoriser le held-out (runs == %d exigé)"
            % (args.runs, REQUIRED_RUNS, REQUIRED_RUNS),
            file=sys.stderr,
        )
    out_dir = Path(args.out_dir)
    try:
        report = execute_campaign(
            args.split, producer, judge=judge, mode="live", max_cost_eur=args.max_cost_eur,
            runs=args.runs, prompt_text=prompt_text, rubric=rubric,
            allow_heldout=args.allow_heldout, dev_report=dev_report,
            config_fingerprint=fingerprint, corpus_dir=corpus_dir,
            exclude_from_leak_scan=(out_dir,),
        )
        report["case_ids"] = [case.case_id for case in load_corpus(args.split, corpus_dir) if case.applicable]
        json_path, md_path = write_report(report, out_dir, args.label)
    except LeakError as error:
        print("FUITE held-out : %s" % error, file=sys.stderr)
        return 1
    except BudgetError as error:
        print("configuration : %s" % error, file=sys.stderr)
        return 2
    except AdapterError as error:
        print("campagne arrêtée (%s) : %s" % (error.kind, error.message), file=sys.stderr)
        return campaign_exit_code(error.kind)
    except (HeldoutBlocked, FixtureError) as error:
        print("campagne arrêtée : %s" % error, file=sys.stderr)
        return 2
    if report.get("abort"):
        print(
            "campagne arrêtée (%s) : %s" % (report["abort"]["kind"], report["abort"]["message"]),
            file=sys.stderr,
        )
    print(render_report_md(report))
    print("\nJSON : %s\nRapport : %s" % (json_path, md_path))
    return report_exit_code(report)


if __name__ == "__main__":
    sys.exit(main())
