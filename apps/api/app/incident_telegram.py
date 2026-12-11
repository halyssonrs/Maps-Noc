"""Private Telegram delivery with an at-most-once policy for uncertain sends."""
import os
import re
from dataclasses import dataclass, field
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit

import httpx


@dataclass(frozen=True)
class Telegram:
    token: str = field(repr=False)
    chat_id: str = field(repr=False)
    origin: str

    @property
    def key(self):
        return sha256(f"{self.token.split(':', 1)[0]}:{self.chat_id}:{self.origin}".encode()).hexdigest()

    @classmethod
    def from_env(cls):
        if os.getenv("SOUL_INCIDENTS_TELEGRAM", "false") != "true":
            return None
        token = Path(os.environ["SOUL_TELEGRAM_TOKEN_FILE"]).read_text(encoding="utf-8").strip()
        chat_id = Path(os.environ["SOUL_TELEGRAM_CHAT_FILE"]).read_text(encoding="utf-8").strip()
        origin = os.environ["SOUL_INCIDENTS_PUBLIC_URL"].strip().rstrip("/")
        url = urlsplit(origin)
        if (not re.fullmatch(r"[1-9]\d{4,15}:[A-Za-z0-9_-]{20,100}", token)
                or not re.fullmatch(r"-[1-9]\d{1,15}", chat_id)
                or url.scheme != "https" or not url.hostname or url.username is not None or url.password is not None
                or url.query or url.fragment or url.path or any(ch.isspace() for ch in origin)):
            raise ValueError("Configuração Telegram inválida. Informe grupo privado e origem HTTPS do Maps NOC.")
        return cls(token, chat_id, origin)


def message(job, origin):
    payload = job["payload"]
    opening = job["event_kind"] == "opening"
    impact = payload.get("impact") if opening else payload.get("recovery_impact")
    if impact:
        kind = payload["impact"]["kind"]
        header = ("🚨 PON indisponível" if kind == "pon_down" else "⚠️ PON parcialmente afetada") if opening else "✅ Conectividade recuperada"
        counts = (f"{impact['offline']} de {impact['total']} clientes vinculados offline observados · "
                  f"{impact['online']} online · {impact['unknown']} sem evidência recente"
                  if impact["radius_available"] else
                  f"RADIUS indisponível · {impact['total']} clientes vinculados; quantidade offline não confirmada")
        candidates = ", ".join(item["code"] for item in payload["candidates"][:12])
        cause = ("Trecho suspeito: " + candidates if candidates else "Causa não confirmada")
        boxes = ", ".join(payload["ctos"][:12]) or "Sem CTO identificada"
        if len(payload["ctos"]) > 12:
            boxes += f" +{len(payload['ctos']) - 12}"
        area = payload.get("area") or "Consulte as CTOs no mapa"
        return (f"{header} · Incidente #{payload['id']}\n"
                f"{payload['olt']} / {payload['pon']}\n{counts}\n"
                f"Região: {area}\nCTOs: {boxes}\n"
                f"{cause if opening else 'Alarme normalizado e sessões confirmadas'}\n"
                f"{origin}/?incidente={payload['id']}")
    header = "⚠️ Trecho óptico suspeito" if opening else "✅ Conectividade recuperada"
    candidates = []
    for item in payload["candidates"][:12]:
        code = item["code"]
        candidates.append(code + (" (suspeita de falha parcial)" if item["scope"] == "fiber" else ""))
    ctos = ", ".join(payload["ctos"][:12]) or "Sem CTO identificada"
    return (
        f"{header} · Incidente #{payload['id']}\n"
        f"{payload['olt']} / {payload['pon']} · {payload['count']} ONUs no incidente\n"
        f"CTOs: {ctos}\n"
        f"Trecho(s): {', '.join(candidates)}\n"
        f"{origin}/?incidente={payload['id']}"
    )


def send(job, client, config):
    try:
        response = client.post(
            f"https://api.telegram.org/bot{config.token}/sendMessage",
            json={"chat_id": config.chat_id, "text": message(job, config.origin), "protect_content": True,
                  "link_preview_options": {"is_disabled": True}},
        )
        body = response.json()
        if not isinstance(body, dict):
            return "uncertain", None
        if response.is_success and body.get("ok") is True:
            result = body.get("result")
            msg_id = result.get("message_id") if isinstance(result, dict) else None
            return ("sent", msg_id) if type(msg_id) is int and msg_id > 0 else ("uncertain", None)
        if response.status_code == 429 and body.get("ok") is False:
            params = body.get("parameters")
            retry = params.get("retry_after") if isinstance(params, dict) else None
            return "rate_limit", retry if type(retry) is int and 0 < retry <= 86400 else 60
        if 400 <= response.status_code < 500 and body.get("ok") is False:
            return "failed", None
    except (httpx.HTTPError, ValueError):
        pass
    return "uncertain", None


def claim(db, config, now):
    db.execute(
        """UPDATE noc.incident_telegram_outbox SET state='uncertain'
           WHERE state='sending' AND claimed_at <= %s""", (now - 120,),
    )
    db.execute(
        """UPDATE noc.incident_telegram_outbox SET state='skipped'
           WHERE state='pending' AND created_at < %s""", (now - 1800,),
    )
    db.execute(
        """UPDATE noc.incident_telegram_outbox r SET state='skipped'
           FROM noc.incident_telegram_outbox o
           WHERE r.state='pending' AND r.event_kind='recovery' AND o.incident_id=r.incident_id
           AND o.event_kind='opening' AND o.state IN ('failed','uncertain','skipped')"""
    )
    return db.execute(
        """WITH due AS (
            SELECT o.id FROM noc.incident_telegram_outbox o JOIN noc.optical_incident i ON i.id=o.incident_id
            WHERE o.state='pending' AND o.destination_key=%s AND o.not_before <= %s AND i.source_mode='live'
              AND (o.event_kind='opening' OR EXISTS (
                SELECT 1 FROM noc.incident_telegram_outbox b WHERE b.incident_id=o.incident_id
                  AND b.event_kind='opening' AND b.destination_key=o.destination_key AND b.state='sent'
              ))
            ORDER BY o.id FOR UPDATE OF o SKIP LOCKED LIMIT 1
        ) UPDATE noc.incident_telegram_outbox o SET state='sending', attempts=o.attempts+1, claimed_at=%s
          FROM due WHERE o.id=due.id RETURNING o.*""", (config.key, now, now),
    ).fetchone()


def deliver_once(connection, client, config, now):
    with connection() as db:
        job = claim(db, config, now)
    if not job:
        return False
    state, value = send(job, client, config)
    not_before = now
    message_id = value if state == "sent" else None
    if state == "rate_limit":
        state = "pending" if job["attempts"] < 5 else "failed"
        not_before += value
    with connection() as db:
        db.execute(
            """UPDATE noc.incident_telegram_outbox SET state=%s, not_before=%s, telegram_message_id=%s
               WHERE id=%s AND state='sending' AND claimed_at=%s""",
            (state, not_before, message_id, job["id"], job["claimed_at"]),
        )
    return True
