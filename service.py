import hashlib
import json
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

PORT = 8105
ROUTES = {"/api/blocks": "add", "/api/verify": "verify", "/api/block": "block"}
# helpers
class Invalid(ValueError):
    """A message safe to display in the local UI."""


def field(p, key, limit):
    value = p.get(key)
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise Invalid(f"Enter {key} (1–{limit} characters).")
    return value.strip()


def rows(db, sql, args=()):
    return [dict(row) for row in db.execute(sql, args)]


VALIDATORS = ["A", "B", "C"]


def canonical(data):
    return json.dumps(data, sort_keys=True, separators=(",", ":")).encode()


def verify(db):
    previous = "0"*64
    total = 0
    for height, row in enumerate(db.execute("SELECT * FROM blocks ORDER BY height")):
        try:
            body = dict(row)
            digest = body.pop("digest")
            if digest != hashlib.sha256(canonical(body)).hexdigest():
                raise InvalidSignature()
            sig = bytes.fromhex(body.pop("signature"))
            Ed25519PublicKey.from_public_bytes(bytes.fromhex(body["public"])).verify(sig, canonical(body))
            votes = json.loads(row["votes"])
            if (row["height"] != height or row["previous"] != previous or
                    row["proposer"] != VALIDATORS[height % 3] or len(set(votes)) != len(votes)
                    or not set(votes) <= set(VALIDATORS) or len(votes) < 2):
                raise InvalidSignature()
            total += 1
            previous = digest
        except (ValueError, TypeError, InvalidSignature):
            return {"valid": False, "at": height}
    return {"valid": True, "count": total, "tip": previous}


def execute(db, action, p):
    if action == "state":
        return {"chain": verify(db), "blocks": rows(db, "SELECT * FROM blocks ORDER BY height DESC LIMIT 50")}
    if action == "verify":
        return verify(db)
    if action == "block":
        return rows(db, "SELECT * FROM blocks WHERE height=?", (int(p["height"]),))
    state = verify(db)
    if not state["valid"]:
        raise Invalid("Chain verification failed. Cannot append.")
    if p.get("tip") != state["tip"]:
        raise Invalid("Tip changed. Reload before submitting.")
    votes = p.get("votes")
    if (not isinstance(votes, list) or not all(v in VALIDATORS for v in votes)
            or len(votes) < 2 or len(votes) != len(set(votes))):
        raise Invalid("Choose at least two different simulated validators.")
    key = Ed25519PrivateKey.generate()
    h = state["count"]
    body = dict(height=h, previous=state["tip"], record=field(p, "record", 500),
                proposer=VALIDATORS[h % 3], votes=json.dumps(sorted(votes)),
                public=key.public_key().public_bytes_raw().hex(),
                created=db.execute("SELECT CURRENT_TIMESTAMP").fetchone()[0])
    body["signature"] = key.sign(canonical(body)).hex()
    body["digest"] = hashlib.sha256(canonical(body)).hexdigest()
    db.execute("""INSERT INTO blocks(height,previous,record,proposer,votes,public,created,signature,digest)
        VALUES (:height,:previous,:record,:proposer,:votes,:public,:created,:signature,:digest)""", body)
    return body
