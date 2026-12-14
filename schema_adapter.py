# schema_adapter.py
import json
import os
from datetime import datetime, timezone

_DATA_DIR = os.environ.get('DATA_DIR', 'data')
try:
    os.makedirs(_DATA_DIR, exist_ok=True)
except Exception:
    pass


def save(key, value):
    try:
        with open(os.path.join(_DATA_DIR, f'{key}.json'), 'w', encoding='utf-8') as f:
            json.dump(value, f, ensure_ascii=False, indent=2)
    except Exception as e:
        print(f"❌ save {key}: {e}", flush=True)


def load(key, default=None):
    try:
        path = os.path.join(_DATA_DIR, f'{key}.json')
        if os.path.exists(path):
            with open(path, 'r', encoding='utf-8') as f:
                return json.load(f)
    except Exception as e:
        print(f"❌ load {key}: {e}", flush=True)
    return default if default is not None else []


def _to_int_or_raw(v):
    if v is None or v == '':
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        return v


def _normalize_ket_qua(kq):
    if kq is None:
        return None
    s = str(kq).strip().upper()
    if "TÀ" in s or "TAI" in s:
        return "TAI"
    if "XỈ" in s or "XIU" in s:
        return "XIU"
    return s


def _ensure_iso_z(s):
    now = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    if not s:
        return now
    s = str(s)
    if s.endswith('Z'):
        return s
    try:
        dt = datetime.fromisoformat(s.replace('Z', '+00:00'))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    except Exception:
        return now


def format_standard(history, limit=None):
    """Entry nội bộ -> 7 trường chuẩn (giống LC79/BetVIP/B52/HitClub)."""
    target = (history or [])[:limit] if limit else (history or [])
    rows = []
    for e in target:
        if not isinstance(e, dict):
            continue
        xuc = e.get("xuc_xac") or []
        d1 = xuc[0] if len(xuc) > 0 else None
        d2 = xuc[1] if len(xuc) > 1 else None
        d3 = xuc[2] if len(xuc) > 2 else None
        stamp = e.get("cap_nhat_luc") or e.get("timestamp") or e.get("last_update")
        rows.append({
            "phien": _to_int_or_raw(e.get("phien")),
            "ket_qua": _normalize_ket_qua(e.get("ket_qua")),
            "xuc_xac_1": _to_int_or_raw(d1),
            "xuc_xac_2": _to_int_or_raw(d2),
            "xuc_xac_3": _to_int_or_raw(d3),
            "tong": _to_int_or_raw(e.get("tong")),
            "cap_nhat_luc": _ensure_iso_z(stamp),
        })
    return rows