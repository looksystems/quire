"""Checks a BigQuery receipt against a sanctioned computation.

Deterministic: no model, no network. Returns {"ok": bool, "reasons": [str]}.
"""
import re

_COMMENT = re.compile(r"--[^\n]*|/\*.*?\*/", re.S)


def _canonical(sql: str) -> str:
    sql = _COMMENT.sub(" ", sql)
    sql = re.sub(r"\s+", " ", sql).strip().rstrip(";")
    return sql.lower()


def attest(sanctioned_sql: str, receipt: dict, shown_value=None) -> dict:
    reasons = []
    for field in ("job_id", "executed_sql", "result"):
        if field not in receipt:
            reasons.append(f"receipt has no {field}")
    if "executed_sql" in receipt and _canonical(receipt["executed_sql"]) != _canonical(sanctioned_sql):
        reasons.append("the SQL that ran is not the sanctioned computation")
    if shown_value is not None and "result" in receipt:
        rows = receipt["result"]
        first = rows[0] if isinstance(rows, list) and rows else rows
        value = next(iter(first.values())) if isinstance(first, dict) and len(first) == 1 else first
        if value != shown_value:
            reasons.append(f"shown value {shown_value!r} is not the receipt's {value!r}")
    return {"ok": not reasons, "reasons": reasons}
