"""Per-provider adapter layer.

Keeps every provider's original routes untouched and exposes an additional
LC79-compatible JSON schema at /api/standard/<game>/<variant>.
The adapter reads each module's own normalized state/history; it never assumes
that upstream APIs share the same field names.
"""
from flask import jsonify


def _first(d, *keys):
    if not isinstance(d, dict):
        return None
    for key in keys:
        value = d.get(key)
        if value is not None and value != "":
            return value
    return None


def _dice_values(row):
    if not isinstance(row, dict):
        return [None, None, None]
    values = row.get("xuc_xac")
    if isinstance(values, (list, tuple)):
        values = list(values[:3])
        return values + [None] * (3 - len(values))
    return [
        _first(row, "xuc_xac_1", "FirstDice", "dice1", "d1", "Dice1"),
        _first(row, "xuc_xac_2", "SecondDice", "dice2", "d2", "Dice2"),
        _first(row, "xuc_xac_3", "ThirdDice", "dice3", "d3", "Dice3"),
    ]


def _number(value):
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return value


def _result(value, dice):
    if value is not None:
        s = str(value).strip().casefold()
        if "tài" in s or "tai" in s or s in ("t", "big"):
            return "TAI"
        if "xỉu" in s or "xiu" in s or s in ("x", "small"):
            return "XIU"
        return str(value).strip().upper()
    if all(v is not None for v in dice):
        total = sum(int(v) for v in dice)
        return "TAI" if total >= 11 else "XIU"
    return None


def _row(row):
    dice = [_number(v) for v in _dice_values(row)]
    total = _number(_first(row, "tong", "total", "DiceSum", "score"))
    if total is None and all(v is not None for v in dice):
        total = sum(dice)
    result_value = _first(row, "ket_qua", "result", "resultName")
    if result_value is None and row.get("BetSide") in (0, "0"):
        result_value = "TAI"
    elif result_value is None and row.get("BetSide") in (1, "1"):
        result_value = "XIU"
    return {
        "phien": _first(row, "phien", "session", "SessionId", "sid", "gameNum", "Expect", "ID"),
        "ket_qua": _result(result_value, dice),
        "xuc_xac_1": dice[0],
        "xuc_xac_2": dice[1],
        "xuc_xac_3": dice[2],
        "tong": total,
        "cap_nhat_luc": _first(row, "last_update", "timestamp", "CreatedDate", "cap_nhat_luc"),
    }


# The source-state map is explicit per provider. This is deliberate: Rikvip,
# Luck8, Son789, Max789, etc. have different upstream payload structures.
SOURCES = {
    "b52club": {
        "tx": ("latest_result", "history100"),
        "md5": ("latest_result_md5", "history101"),
        "sicbo": (None, "sicbo_history"),
    },
    "hitclub": {
        "tx": ("latest_result", "history100"),
        "md5": ("latest_result_md5", "history101"),
        "sicbo": (None, "sicbo_history"),
    },
    "789club": {"tx": (None, "tx_history"), "sicbo": (None, "sicbo_history")},
    "xocdia88": {"tx": ("latest_result", "tx_history"), "md5": ("latest_result_md5", "md5_history")},
    "max789": {"tx": ("latest_result", "tx_history"), "md5": ("latest_result_md5", "md5_history")},
    "rikvip": {"tx": ("latest_result", "hu_history"), "md5": ("latest_result_md5", "md5_history"), "sicbo": (None, "sicbo_history")},
    "sao789": {"tx": ("latest_result", "tx_history"), "md5": ("latest_result_md5", "md5_history")},
    "son789": {"tx": ("tx_data", "tx_data.lich_su_cuoc")},
    "sumclub": {"tx": ("latest_result", "tx_history"), "md5": ("latest_result_md5", "md5_history")},
}


def _resolve(module, dotted):
    value = module
    for part in dotted.split("."):
        if isinstance(value, dict):
            value = value.get(part)
        else:
            value = getattr(value, part, None)
        if value is None:
            return None
    return value


def attach_standard_routes(app, modules):
    @app.get("/api/standard")
    def standard_index():
        return jsonify({
            "schema": ["phien", "ket_qua", "xuc_xac_1", "xuc_xac_2", "xuc_xac_3", "tong", "cap_nhat_luc"],
            "note": "LC79-compatible output. Original provider endpoints remain unchanged.",
            "routes": [f"/api/standard/{game}/{variant}" for game, variants in SOURCES.items() for variant in variants],
        })

    @app.get("/api/standard/<game>/<variant>")
    def standard_latest(game, variant):
        game = game.lower()
        variant = variant.lower()
        spec = SOURCES.get(game, {}).get(variant)
        module = modules.get(game)
        if spec is None or module is None:
            return jsonify({"error": "unknown_game_or_variant", "game": game, "variant": variant}), 404
        latest_name, history_name = spec
        latest = _resolve(module, latest_name) if latest_name else None
        history = _resolve(module, history_name) or []
        if not latest or not any(v is not None for v in (latest.values() if isinstance(latest, dict) else [])):
            latest = history[0] if history else None
        if not latest:
            return jsonify({"error": "no_data_yet", "game": game, "variant": variant, "data": None}), 503
        # Son789's live snapshot has scalar dice fields rather than xuc_xac list.
        if game == "son789" and variant == "tx":
            latest = {
                "phien": latest.get("phien"),
                "xuc_xac_1": latest.get("xuc_xac_1"),
                "xuc_xac_2": latest.get("xuc_xac_2"),
                "xuc_xac_3": latest.get("xuc_xac_3"),
                "tong": latest.get("tong"),
                "ket_qua": latest.get("ket_qua"),
                "last_update": latest.get("last_update"),
            }
        return jsonify(_row(latest))

    @app.get("/api/standard/<game>/<variant>/history")
    def standard_history(game, variant):
        game = game.lower()
        variant = variant.lower()
        spec = SOURCES.get(game, {}).get(variant)
        module = modules.get(game)
        if spec is None or module is None:
            return jsonify({"error": "unknown_game_or_variant", "game": game, "variant": variant}), 404
        history_name = spec[1]
        history = _resolve(module, history_name) or []
        if not isinstance(history, list):
            history = []
        from flask import request
        limit = request.args.get("limit", default=100, type=int)
        limit = max(1, min(limit or 100, 1000))
        return jsonify([_row(item) for item in history[:limit] if isinstance(item, dict)])

    # Luck8 contains many game IDs in one provider module. Its upstream data
    # envelope differs from other providers and is adapted by the Luck8 parser.
    @app.get("/api/standard/luck8/<gid>")
    def luck8_latest(gid):
        module = modules.get("luck8")
        if module is None or gid not in getattr(module, "latest", {}):
            return jsonify({"error": "unknown_luck8_game", "game": gid}), 404
        latest = module.latest.get(gid) or {}
        if not latest:
            return jsonify({"error": "no_data_yet", "data": None}), 503
        return jsonify(_row(latest))

    @app.get("/api/standard/luck8/<gid>/history")
    def luck8_history(gid):
        module = modules.get("luck8")
        if module is None or gid not in getattr(module, "history", {}):
            return jsonify({"error": "unknown_luck8_game", "game": gid}), 404
        from flask import request
        limit = max(1, min(request.args.get("limit", 100, type=int) or 100, 1000))
        return jsonify([_row(item) for item in module.history.get(gid, [])[:limit] if isinstance(item, dict)])
