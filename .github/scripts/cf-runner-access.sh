#!/usr/bin/env bash
# Deja pasar a ESTE runner por Bot Fight Mode de Cloudflare mientras dura el job, para leer https://datos.gefy.dev
# (el caché de Forgejo) con el proxy de Cloudflare activado. Bot Fight Mode (plan Free) no se puede saltear por hostname
# ni con reglas WAF; las IP Access Rules sí se evalúan antes. Se crea una regla Allow solo para la IP del runner
# y se borra al final. Cualquier fallo es un aviso, nunca corta el job (los datos conservan el último valor bueno).
#
#   cf-runner-access.sh allow    crea la regla (y limpia huérfanas de más de 1 h) y espera a que pase el desafío
#   cf-runner-access.sh revoke   borra la regla de este run (usarlo con `if: always()`)
#
# Env: CF_FIREWALL_TOKEN (secret; permiso Zone → Firewall Services → Edit, solo gefy.dev). Sin él, se omite.
#      CF_ZONE_ID (opcional, por defecto gefy.dev), GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_ENV (los pone Actions).
set -uo pipefail

MODE="${1:-}"
ZONE="${CF_ZONE_ID:-e1d2dad3bddc4994828e1db755bdcf16}"
API="https://api.cloudflare.com/client/v4/zones/$ZONE/firewall/access_rules/rules"
TAG="datos.gefy.dev ci"
NOTE="$TAG ${GITHUB_REPOSITORY:-local} run ${GITHUB_RUN_ID:-0}"
warn() { echo "::warning::cf-runner-access: $*"; }

if [ -z "${CF_FIREWALL_TOKEN:-}" ]; then warn "sin CF_FIREWALL_TOKEN: se omite (si datos.gefy.dev tiene proxy, la lectura será desafiada)"; exit 0; fi
cf() { curl -sS --max-time 20 -H "Authorization: Bearer $CF_FIREWALL_TOKEN" -H "Content-Type: application/json" "$@"; }

case "$MODE" in
  allow)
    IP="$(curl -sS --max-time 15 https://api.ipify.org || true)"
    if ! [[ "$IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then warn "no pude averiguar la IP pública del runner"; exit 0; fi
    # Limpia huérfanas de runs cancelados: solo reglas con NUESTRA nota y más de 1 h de antigüedad.
    OLD="$(cf "$API?per_page=100&notes=$(printf %s "$TAG" | sed 's/ /%20/g')" | jq -r --arg tag "$TAG" '.result[]? | select((.notes // "") | startswith($tag)) | select((.created_on | sub("\\.[0-9]+";"") | fromdateiso8601) < (now - 3600)) | .id' 2>/dev/null || true)"
    for id in $OLD; do cf -X DELETE "$API/$id" >/dev/null && echo "limpié regla huérfana $id"; done
    RES="$(cf -X POST "$API" --data "$(jq -n --arg ip "$IP" --arg n "$NOTE" '{mode:"whitelist",configuration:{target:"ip",value:$ip},notes:$n}')")"
    ID="$(printf %s "$RES" | jq -r '.result.id // empty' 2>/dev/null)"
    if [ -z "$ID" ]; then warn "no pude crear la regla: $(printf %s "$RES" | jq -c '.errors // .' 2>/dev/null | cut -c1-200)"; exit 0; fi
    echo "CF_RUNNER_RULE_ID=$ID" >> "${GITHUB_ENV:-/dev/null}"
    echo "regla creada para el runner (id $ID)"
    for i in $(seq 1 12); do
      CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 https://datos.gefy.dev/healthz || true)"
      if [ "$CODE" = "200" ]; then echo "datos.gefy.dev accesible tras ${i} intento(s)"; exit 0; fi
      sleep 5
    done
    warn "datos.gefy.dev sigue sin responder 200 (último código $CODE)"
    ;;
  revoke)
    ID="${CF_RUNNER_RULE_ID:-}"
    if [ -z "$ID" ]; then
      # Por si el id no llegó al entorno: busca por la nota de este run.
      ID="$(cf "$API?per_page=100" | jq -r --arg n "$NOTE" '.result[]? | select(.notes == $n) | .id' 2>/dev/null | head -n1 || true)"
    fi
    if [ -z "$ID" ]; then echo "no hay regla de este run para borrar"; exit 0; fi
    if cf -X DELETE "$API/$ID" | jq -e '.success' >/dev/null 2>&1; then echo "regla $ID borrada"; else warn "no pude borrar la regla $ID (la limpieza de huérfanas la borrará en el próximo run)"; fi
    ;;
  *) echo "uso: $0 allow|revoke" >&2; exit 2 ;;
esac
exit 0
