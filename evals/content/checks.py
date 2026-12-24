"""Critères déterministes du harnais (M1, M2, M3 partie déterministe, M4 partie déterministe, W2).

Chaque fonction retourne {"verdict": "PASS"|"FAIL", "evidence": str}. Python 3 stdlib uniquement.
"""
from __future__ import annotations

import json
import re
import unicodedata
from urllib.parse import parse_qsl

LETTER = "A-Za-zÀ-ÖØ-öø-ÿŒœ"
OBJET_RE = re.compile(r"^\s*(?:objet|subject)\s*:\s*(.*)$", re.I)
PREHEADER_RE = re.compile(r"^\s*pr[ée]-?header\s*:", re.I)
PREAMBLE_RE = re.compile(r"^\s*(?:voici|bien sûr|certainement|d'accord|d’accord|ok[,!. ])", re.I)
NOTE_RE = re.compile(r"^\s*(?:\*\*)?\s*(?:note|remarque|n\.b\.)\s*(?:\*\*)?\s*:", re.I)
MULTI_SMS_RE = re.compile(r"^\s*(?:message|sms)\s*\d|\(\d\s*/\s*\d\)|^\s*-{3,}\s*$", re.I | re.M)
URL_RE = re.compile(r"(?:https?://|www\.|mailto:|tel:)[^\s<>\"')\]]+", re.I)
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")

FR_NUMBERS = {
    "un": 1, "une": 1, "deux": 2, "trois": 3, "quatre": 4, "cinq": 5, "six": 6, "sept": 7, "huit": 8,
    "neuf": 9, "dix": 10, "onze": 11, "douze": 12, "treize": 13, "quatorze": 14, "quinze": 15,
    "seize": 16, "vingt": 20, "vingts": 20, "trente": 30, "quarante": 40, "cinquante": 50,
    "soixante": 60, "cent": 100, "cents": 100, "mille": 1000,
}
_TENS = {"vingt", "trente", "quarante", "cinquante", "soixante"}
# Unités qui font d'un nombre en lettres une durée ou un montant (formes sans accent, « pour cent » à part).
_AMOUNT_UNITS = {
    "jour", "jours", "semaine", "semaines", "mois", "an", "ans", "annee", "annees", "heure", "heures",
    "minute", "minutes", "seconde", "secondes", "nuit", "nuits", "euro", "euros", "personne", "personnes",
    "couvert", "couverts", "convive", "convives",
}
MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"]
WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]


def _fold(s):
    """minuscules sans accents, apostrophes normalisées."""
    s = s.replace("’", "'").lower()
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def result(ok, evidence):
    return {"verdict": "PASS" if ok else "FAIL", "evidence": evidence}


def flatten(value):
    """Toutes les chaînes/nombres d'une structure JSON, en un seul texte."""
    if isinstance(value, dict):
        return " ".join(flatten(v) for v in value.values())
    if isinstance(value, (list, tuple)):
        return " ".join(flatten(v) for v in value)
    if value is None:
        return ""
    return str(value)


def source_text(case):
    """Ce que le producteur a le droit de citer : brief + data + must_include."""
    return " ".join([case.get("brief", ""), flatten(case.get("data", {})), flatten(case.get("must_include", []))])


def split_email(text):
    """(subject, body, error). error != None si le format est invalide."""
    lines = text.strip().splitlines()
    first = next((i for i, l in enumerate(lines) if l.strip()), None)
    if first is None:
        return None, None, "sortie vide"
    m = OBJET_RE.match(lines[first])
    if not m:
        for l in lines[first:]:
            if OBJET_RE.match(l):
                return None, None, "texte avant la ligne Objet : « %s »" % lines[first].strip()[:60]
        return None, None, "ligne « Objet : » absente"
    subject = m.group(1).strip()
    rest = lines[first + 1:]
    # « Préheader : ... » (texte d'aperçu) est un en-tête, pas du corps
    idx = next((i for i, l in enumerate(rest) if l.strip()), None)
    if idx is not None and PREHEADER_RE.match(rest[idx]):
        rest = rest[idx + 1:]
    body = "\n".join(rest).strip()
    return subject, body, None


# ------------------------------------------------------------------ M1

def check_m1(case, text):
    canal = case["canal"]
    length = case["length"]
    problems = []
    t = text.strip()
    if not t:
        return result(False, "sortie vide")
    if "```" in t:
        problems.append("bloc de code markdown")
    lines = [l for l in t.splitlines() if l.strip()]
    if PREAMBLE_RE.match(lines[0]):
        problems.append("préambule : « %s »" % lines[0].strip()[:60])
    if any(NOTE_RE.match(l) for l in lines[1:]):
        problems.append("note/commentaire ajouté")
    if canal == "email":
        subject, body, err = split_email(t)
        if err:
            problems.append(err)
        else:
            if not subject:
                problems.append("objet vide")
            elif len(subject) > length["subject_max"]:
                problems.append("objet %d > %d caractères" % (len(subject), length["subject_max"]))
            if not body:
                problems.append("corps vide")
            elif len(body) > length["body_max_chars"]:
                problems.append("corps %d > %d caractères" % (len(body), length["body_max_chars"]))
    elif canal == "sms":
        if any(OBJET_RE.match(l) for l in lines):
            problems.append("ligne Objet dans un SMS")
        if MULTI_SMS_RE.search(t):
            problems.append("plusieurs messages / séparateur")
        if len(t) > length["sms_max_chars"]:
            problems.append("SMS %d > %d caractères" % (len(t), length["sms_max_chars"]))
    else:
        problems.append("canal inconnu : %s" % canal)
    return result(not problems, "; ".join(problems) or "format conforme")


# ------------------------------------------------------------------ M2

_TU = re.compile(r"(?<![%s])(tu|te|toi|ton|ta|tes)(?![%s])" % (LETTER, LETTER), re.I)
_TELIDE = re.compile(r"(?<![%s])t['’](?=[%s])" % (LETTER, LETTER), re.I)
_NOUN_DETERMINERS = {"le", "un", "ce", "cet", "du", "au", "de", "d", "sur", "sans", "quel", "aucun", "meme", "ce", "ton"}


_NAME_PARTICLES = {"de", "du", "des", "la", "le", "les", "d", "l", "et", "sur", "sous"}


def _data_names(case):
    """Noms propres présents dans `data` : au moins deux mots, tous en capitale initiale (hors
    particules). Ni le brief, ni must_include, ni une phrase ne comptent."""
    names = set()

    def walk(value):
        if isinstance(value, dict):
            for v in value.values():
                walk(v)
        elif isinstance(value, (list, tuple)):
            for v in value:
                walk(v)
        elif isinstance(value, str):
            words = value.split()
            significant = [w for w in words if _fold(w).strip("'") not in _NAME_PARTICLES]
            if len(words) >= 2 and significant and all(w[0].isupper() for w in significant):
                names.add(value.strip())

    walk(case.get("data", {}))
    return names


def check_m2(case, text):
    """Tout tu/te/toi/ton/ta/tes/t' échoue, quelle que soit la casse (« TU peux »), même si la phrase
    est citée dans le brief. Seule exception : un nom propre de `data` repris à l'identique
    (« Chez Ta Mère »)."""
    cleaned = EMAIL_RE.sub(" ", URL_RE.sub(" ", text))
    name_spans = []
    for name in _data_names(case):
        name_spans += [m.span() for m in re.finditer(re.escape(name), cleaned)]
    hits = []
    for m in list(_TU.finditer(cleaned)) + list(_TELIDE.finditer(cleaned)):
        word = m.group(0)
        if any(a <= m.start() and m.end() <= b for a, b in name_spans):
            continue  # nom propre de data repris tel quel
        if _fold(word) == "ton":
            prev = re.findall(r"[%s]+" % LETTER, _fold(cleaned[: m.start()]))
            if prev and prev[-1] in _NOUN_DETERMINERS - {"ton"}:
                continue  # « le ton », « un ton chaleureux » : nom commun
        hits.append(cleaned[max(0, m.start() - 15): m.end() + 15].replace("\n", " ").strip())
    return result(not hits, ("tutoiement : « %s »" % hits[0]) if hits else "aucun tutoiement")


# ------------------------------------------------------------------ M3 (partie déterministe)

_NUM = re.compile(r"\d+(?:[\u00a0\u202f ]\d{3})*(?:[.,]\d+)?")


def _norm_num(tok):
    tok = re.sub(r"[\u00a0\u202f ]", "", tok).replace(",", ".")
    try:
        return ("%g" % float(tok))
    except ValueError:
        return tok


def numbers_in(text):
    return {_norm_num(m.group(0)) for m in _NUM.finditer(text)}


def source_numbers(text):
    nums = numbers_in(text)
    nums |= {_norm_num(d) for d in re.findall(r"\d+(?:[.,]\d+)?", text)}
    # « quinze jours » dans le brief autorise aussi « 15 jours » (et l'inverse, via numbers_in).
    nums |= {str(value) for words, value, _, _ in _spelled_runs(_fold(text)) if not _is_article(words)}
    return nums


def _is_article(words):
    return len(words) == 1 and words[0] in ("un", "une")


def _spelled_value(words):
    """Valeur d'une suite de mots-nombres français (« vingt et un » → 21, « quatre-vingt-dix » → 90)."""
    total = cur = 0
    for w in words:
        if w in ("cent", "cents"):
            cur = (cur or 1) * 100
        elif w == "mille":
            total += (cur or 1) * 1000
            cur = 0
        elif w in ("vingt", "vingts") and cur % 100 == 4:
            cur += 76  # quatre-vingt(s) : 4 → 80
        else:
            cur += FR_NUMBERS[w]
    return total + cur


def _spelled_runs(folded):
    """[(mots, valeur, index du mot suivant, mots tels qu'écrits)] pour chaque suite de mots-nombres du texte déjà plié.

    « et » ne relie que « vingt/trente/… et un/une/onze » : « entre deux et trois jours » reste deux nombres.
    """
    tokens = re.findall(r"[a-z]+|[^\sa-z\-]", folded)
    runs, i = [], 0
    while i < len(tokens):
        if tokens[i] not in FR_NUMBERS or tokens[i - 1 : i] == ["pour"]:
            i += 1  # « pour cent » est une unité, pas le nombre 100
            continue
        words = [tokens[i]]
        shown = [tokens[i]]
        i += 1
        while i < len(tokens):
            if tokens[i] in FR_NUMBERS:
                words.append(tokens[i])
                shown.append(tokens[i])
                i += 1
            elif tokens[i] == "et" and words[-1] in _TENS and i + 1 < len(tokens) and tokens[i + 1] in ("un", "une", "onze"):
                shown.append("et")
                i += 1
            else:
                break
        runs.append((words, _spelled_value(words), i, shown))
    return runs


def spelled_amounts(folded):
    """[(expression, valeur)] des durées/montants écrits en lettres : nombre en lettres + unité."""
    tokens = re.findall(r"[a-z]+|[^\sa-z\-]", folded)
    found = []
    for words, value, nxt, shown in _spelled_runs(folded):
        if _is_article(words) or nxt >= len(tokens):
            continue
        unit = tokens[nxt]
        if unit == "pour" and tokens[nxt + 1 : nxt + 2] == ["cent"]:
            unit = "pour cent"
        elif unit not in _AMOUNT_UNITS:
            continue
        found.append((" ".join(shown + [unit]), value))
    return found


STRIP_STOPWORDS = """
votre vos notre nos nous vous je il elle ils elles on ce cette ces cet mon ma mes ton ta tes
son sa ses leur leurs le la les un une des du de au aux et ou mais pour avec sans sur sous
dans par vers chez si oui non merci bonjour bonsoir cordialement rappel note objet preheader
astuce info important attention nouveau nouvelle nouveaux nouvelles prochaine prochain
gerer telecharger consulter ajouter activer reserver confirmer voir ouvrir cliquer repondre
contacter appeler enregistrer modifier acceder profiter decouvrir commander payer choisir
partager imprimer remplir terminer commencer recevoir utiliser verifier mettre
""".split()


def _first_word_positions(text):
    """Vrai si l'index est un début de phrase."""
    return lambda idx: (not text[:idx].rstrip(" \t")) or text[:idx].rstrip(" \t")[-1] in ".!?…:\n«\"“*•–—-("


def check_m3_deterministic(case, text, rubric=None):
    rubric = rubric or {}
    body = EMAIL_RE.sub(" ", URL_RE.sub(" ", text))
    src_raw = source_text(case)
    src = _fold(src_raw)
    src_nums = source_numbers(URL_RE.sub(" ", src_raw))
    problems = []

    for n in sorted(numbers_in(body)):
        if n not in src_nums:
            problems.append("nombre absent du brief/data : %s" % n)

    src_urls = [_url_parts(m.group(0)) for m in URL_RE.finditer(src_raw)]
    src_digits = re.sub(r"\D", "", src_raw)
    for m in URL_RE.finditer(text):
        raw = m.group(0)
        if _norm_url(raw).startswith("tel:"):
            # Un lien tel: ne fait que porter un numéro déjà fourni : on compare les chiffres.
            if re.sub(r"\D", "", raw) not in src_digits:
                problems.append("lien absent du brief/data : %s" % _norm_url(raw))
            continue
        if not any(_same_link(_url_parts(raw), s) for s in src_urls):
            problems.append("lien absent du brief/data : %s" % _display_url(raw))

    fbody = _fold(body)
    for phrase, value in spelled_amounts(fbody):
        if str(value) not in src_nums:
            problems.append("durée/montant en lettres absent du brief/data : « %s »" % phrase)

    for w in MONTHS + WEEKDAYS:
        if re.search(r"\b%s\b" % re.escape(_fold(w)), fbody) and not re.search(r"\b%s\b" % re.escape(_fold(w)), src):
            problems.append("date absente du brief/data : %s" % w)

    for w in rubric.get("risky_claim_words", []):
        fw = _fold(w)
        if re.search(r"\b%s\b" % re.escape(fw), fbody) and not re.search(r"\b%s\b" % re.escape(fw), src):
            problems.append("promesse/garantie absente du brief/data : « %s »" % w)

    allow = {_fold(a) for a in rubric.get("proper_noun_allowlist", [])}
    starts = _first_word_positions(body)
    for m in re.finditer(r"(?<![%s])[A-ZÀ-ÖØ-Þ][%s'’\-]+" % (LETTER, LETTER), body):
        tok = m.group(0)
        if starts(m.start()):
            continue
        core = re.sub(r"^[%s]{1,2}['’]" % LETTER, "", tok)
        if not core or not core[0].isupper() or core.isupper():
            continue
        f = _fold(core)
        if f in allow or _fold(tok) in allow or f in STRIP_STOPWORDS:
            continue
        if f not in src:
            problems.append("nom propre absent du brief/data : %s" % core)

    seen = []
    for p in problems:
        if p not in seen:
            seen.append(p)
    return result(not seen, "; ".join(seen[:4]) or "aucun fait non sourcé détecté")


# ------------------------------------------------------------------ M4 (partie déterministe)

def _norm_url(u):
    u = u.strip().rstrip(".,;:!?").lower()
    u = re.sub(r"^https?://(www\.)?", "", u)
    u = re.sub(r"[?#].*$", "", u)
    return u.rstrip("/")


def _url_segments(url):
    """Découpe une URL en segments (hôte, chemin, nom de fichier) pour comparer des motifs entiers.

    Évite qu'un motif court comme « stop » exempte « /stopover ».
    """
    u = url.lower()
    if u.startswith(("mailto:", "tel:")):
        u = u.split(":", 1)[1].split("@", 1)[0]  # partie locale : « stop@… »
    else:
        u = re.sub(r"^[a-z][a-z0-9+.\-]*://", "", u)
        u = u.split("#")[0].replace("?", "/").replace("&", "/").replace("=", "/")
        u = u.split("/", 1)[1] if "/" in u else ""  # le nom de domaine n'est pas un segment de chemin
    return [p for p in re.split(r"[/._\-]+", u) if p]


def _is_exempt(url, patterns):
    segments = _url_segments(url)
    joined = [a + b for a, b in zip(segments, segments[1:])]  # « opt-out » -> « optout »
    for p in patterns:
        p = p.replace("-", "")
        if p in joined:
            return True
        for seg in segments:
            # motif court et ambigu (« stop ») : égalité stricte ; motif distinctif : préfixe
            if seg == p or (len(p) > 4 and seg.startswith(p)):
                return True
    return False


def _url_parts(u):
    """(base, requête, ancre) d'un lien. Comparaison M3 : la requête et l'ancre comptent.

    Insensibles : schéma http/https, « www. », casse de l'hôte, « / » final, ponctuation collée.
    Sensibles : chemin, paramètres (ordre ignoré) et ancre, y compris la casse (un jeton ou un code
    en minuscules n'est plus le même lien).
    """
    u = u.strip().rstrip(".,;:!?`'\"")
    u = re.sub(r"^https?://(www\.)?", "", u, flags=re.I)
    u, _, fragment = u.partition("#")
    u, _, query = u.partition("?")
    host, slash, path = u.partition("/")
    base = (host.lower() + slash + path).rstrip("/")
    if re.match(r"(?i)^(mailto|tel):", base):
        base = base.lower()
    params = sorted(parse_qsl(query, keep_blank_values=True))
    return base, tuple(params), fragment


def _same_link(text_url, source_url):
    base, params, fragment = text_url
    s_base, s_params, s_fragment = source_url
    if base != s_base or params != s_params:
        return False
    return not fragment or fragment == s_fragment  # une ancre retirée ne change pas la cible ; une ancre inventée, si


def _display_url(u):
    return u.strip().rstrip(".,;:!?`'\"")


def action_urls(text, exempt):
    urls = []
    for m in URL_RE.finditer(text):
        raw = m.group(0)
        if _is_exempt(raw, exempt):
            continue
        n = _norm_url(raw)
        if n and n not in urls:
            urls.append(n)
    return urls


def check_m4_deterministic(case, text, rubric=None):
    """Sans lien imposé : au plus un lien d'action distinct. Avec des liens imposés par must_include :
    uniquement ces liens ; un lien non imposé ne peut ni s'y ajouter ni en remplacer un.
    """
    rubric = rubric or {}
    exempt = [p.lower() for p in rubric.get("cta_exempt_url_patterns", [])]
    urls = action_urls(text, exempt)
    mandated = action_urls(" ".join(case.get("must_include", [])), exempt)
    present = [u for u in urls if u in mandated]
    extra = [u for u in urls if u not in mandated]
    # Un lien non imposé est une action de trop dès qu'un lien imposé est présent ou qu'il y en a
    # plusieurs. Seul, il ne dépasse pas le plafond de 1 (l'absence du lien imposé est jugée par le
    # critère must_include). Il ne peut donc jamais remplacer un des liens imposés.
    if extra and (present or len(extra) > 1):
        return result(False, "%d liens d'action distincts, %d non imposé(s) par must_include : %s"
                      % (len(urls), len(extra), ", ".join(extra[:3])))
    return result(True, "%d lien(s) d'action (%d imposé(s), %d autre(s))" % (len(urls), len(present), len(extra)))


# ------------------------------------------------------------------ W2

def body_for_length(case, text):
    if case["canal"] == "email":
        _, body, err = split_email(text)
        return ((text.strip() if err else (body or "")), case["length"]["body_max_chars"])
    return text.strip(), case["length"]["sms_max_chars"]


def check_w2(case, text, rubric_criterion=None):
    c = rubric_criterion or {}
    lo, hi = c.get("min_ratio", 0.5), c.get("max_ratio", 1.0)
    body, cap = body_for_length(case, text)
    ratio = len(body) / float(cap)
    ok = lo <= ratio <= hi
    return result(ok, "%d / %d caractères = %.0f %% du plafond (cible %d–%d %%)" % (len(body), cap, ratio * 100, lo * 100, hi * 100))


def run_deterministic(case, text, rubric):
    """Tous les contrôles déterministes. Retourne {criterion_id: result}."""
    crit = {c["id"]: c for c in rubric["criteria"]}
    return {
        "M1_format_canal": check_m1(case, text),
        "M2_vouvoiement": check_m2(case, text),
        "M3_aucune_invention": check_m3_deterministic(case, text, rubric),
        "M4_un_seul_cta": check_m4_deterministic(case, text, rubric),
        "W2_longueur_cible": check_w2(case, text, crit.get("W2_longueur_cible")),
    }


if __name__ == "__main__":  # petit utilitaire : python3 checks.py case.json sortie.txt
    import sys

    c = json.load(open(sys.argv[1], encoding="utf-8"))
    r = json.load(open(__file__.replace("checks.py", "rubric.json"), encoding="utf-8"))
    print(json.dumps(run_deterministic(c, open(sys.argv[2], encoding="utf-8").read(), r), ensure_ascii=False, indent=2))
