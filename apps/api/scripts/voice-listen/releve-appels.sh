#!/usr/bin/env bash
# Relevé des N premiers appels voix après la PR #780 (lecture seule, ssh sokar). Journaux de prod : ~15 jours.
# Sortie : par appel, cache des requêtes terminées, premier fragment, délai fin de parole → voix, dialogue et brouillons.
set -euo pipefail
N="${1:-5}"
DIR="$HOME/.local/share/suppernote/releve-appels"; mkdir -p "$DIR/calls"
OUT=$(mktemp -d)
ssh sokar "zcat -f /var/log/sokar/api-out.log* 2>/dev/null | grep -F '[llm-usage] structured request completed' | sed 's/^[^{]*//'" > "$OUT/req.jsonl" || true
# Les journaux tournent : on garde chaque ligne vue, et le relevé de chaque appel dès sa première apparition.
cat "$OUT/req.jsonl" >> "$DIR/req-all.jsonl"; sort -u "$DIR/req-all.jsonl" -o "$DIR/req-all.jsonl"
cp "$DIR/req-all.jsonl" "$OUT/req.jsonl"
if [ ! -s "$OUT/req.jsonl" ]; then echo "AUCUNE_DONNEE : la ligne [llm-usage] n'est pas encore en prod (PR #780 non déployée ?)"; exit 0; fi
jq -rs 'sort_by(.time) | .[].callId' "$OUT/req.jsonl" | awk '!seen[$0]++' | while read -r c; do grep -qxF "$c" "$DIR/order.txt" 2>/dev/null || echo "$c" >> "$DIR/order.txt"; done
head -n "$N" "$DIR/order.txt" > "$OUT/calls.txt"
echo "Appels trouvés : $(wc -l < "$OUT/calls.txt" | tr -d ' ') (attendus : $N)"
while read -r CID; do
  F="$DIR/calls/$(echo "$CID" | tr -c 'A-Za-z0-9\n' '_').txt"
  # Appel encore en cours de journalisation le jour même : on refait le relevé tant qu'il a moins d'un jour.
  if [ -s "$F" ] && [ -n "$(find "$F" -mtime +0 2>/dev/null)" ]; then cat "$F"; continue; fi
  {
  echo; echo "=================== $CID"
  jq -s --arg c "$CID" '[.[] | select(.callId==$c)] as $r |
    { requetes_terminees: ($r|length),
      entree: ($r|map(.inputTokens//0)|add), cache: ($r|map(.cachedInputTokens//0)|add),
      taux_cache: (if ($r|map(.inputTokens//0)|add)>0 then (($r|map(.cachedInputTokens//0)|add) / ($r|map(.inputTokens//0)|add) * 100 | round) else null end),
      par_type: ($r|group_by(.kind)|map({(.[0].kind//"?"): {n:length, entree:(map(.inputTokens//0)|add), cache:(map(.cachedInputTokens//0)|add)}})|add),
      servi_par: ($r|group_by(.servedBy)|map({(.[0].servedBy//"inconnu"): length})|add),
      premier_fragment_ms_mediane: ($r|map(.firstTextMs)|map(select(.!=null))|sort|if length>0 then .[(length/2|floor)] else null end),
      premier_fragment_ms_avec_cache: ($r|map(select((.cachedInputTokens//0)>1000)|.firstTextMs)|map(select(.!=null))|sort|if length>0 then .[(length/2|floor)] else null end),
      premier_fragment_ms_sans_cache: ($r|map(select((.cachedInputTokens//0)<=1000)|.firstTextMs)|map(select(.!=null))|sort|if length>0 then .[(length/2|floor)] else null end) }' "$OUT/req.jsonl"
  ssh -n sokar "LEG=\$(zcat -f /var/log/sokar/api-out.log* | grep -F '$CID' | grep -o '\"callLegId\":\"[^\"]*\"' | head -1 | cut -d'\"' -f4);
    cd /opt/sokar/apps/api && set -a && . ./.env >/dev/null 2>&1; DB=\"\${DATABASE_URL%%\\?*}\";
    psql \"\$DB\" -At -F ' | ' -c \"select c.id, c.created_at, c.duration_sec, c.outcome, r.name from calls c join restaurants r on r.id=c.restaurant_id where c.call_sid='\$LEG'\";
    psql \"\$DB\" -At -F ' | ' -c \"select 'fin de parole → voix (ms), médiane : ' || percentile_cont(0.5) within group (order by t.end_of_speech_to_first_audio_ms) from voice_turn_telemetry t join calls c on c.id=t.call_id where c.call_sid='\$LEG'\";
    echo '--- dialogue (appelant | Léa)';
    psql \"\$DB\" -At -F ' | ' -c \"select d.sequence, d.caller_text, d.agent_text, array_to_string(d.tools, ',') from voice_debug_turns d join calls c on c.id=d.call_id where c.call_sid='\$LEG' order by d.sequence\";
    echo '--- brouillons du modèle (phrase → brouillon)';
    zcat -f /var/log/sokar/api-out.log* | grep -F '$CID' | grep -F '\"voiceDebug\":\"structured_output' | sed 's/^[^{]*//' | jq -r '[.transcript, .draft, .say] | join(\" | \")'" 2>&1
  } > "$F" 2>&1; cat "$F"
done < "$OUT/calls.txt"
