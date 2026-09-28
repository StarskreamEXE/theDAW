"""Local preset persistence. Never streams real-time audio through HTTP.

Uses a small preset-only SQLite file, not another library/project database.
All SQL values are bound, names are limited, IDs are validated UUIDs, and
updates use optimistic revisions so two open windows cannot silently overwrite.
"""

from __future__ import annotations
import json
import math
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID, uuid4
from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field, StrictFloat, StrictInt, ConfigDict

router = APIRouter(tags=["void"])
HERE = Path(__file__).resolve().parent
SCHEMA = json.loads((HERE / "schema.json").read_text(encoding="utf-8"))
PARAMS = {p["key"]: p for p in SCHEMA["params"]}


class PresetCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=80)
    params: dict[str, StrictFloat | StrictInt]
    version: int = Field(default=1, ge=1, le=1)


class PresetUpdate(PresetCreate):
    revision: int = Field(ge=1)


def clean_params(params: dict[str, float]) -> dict[str, float]:
    unknown = params.keys() - PARAMS.keys()
    if unknown:
        raise HTTPException(422, f"Unknown parameters: {', '.join(sorted(unknown))}")
    result = {k: p["default"] for k, p in PARAMS.items()}
    for k, v in params.items():
        if (
            isinstance(v, bool)
            or not isinstance(v, (float, int))
            or not math.isfinite(v)
        ):
            raise HTTPException(422, f"Non-finite/non-numeric parameter: {k}")
        p = PARAMS[k]
        if not p["min"] <= v <= p["max"]:
            raise HTTPException(422, f"Parameter out of range: {k}")
        result[k] = int(math.floor(v + 0.5)) if p["step"] == 1 else v
    return result


def clean_name(name: str) -> str:
    value = name.strip()
    if not value or any(ord(c) < 32 for c in value):
        raise HTTPException(422, "Preset name is empty or contains control characters")
    return value


@contextmanager
def db():
    root = Path(
        os.environ.get(
            "THEDAW_VOID_PRESETS_DIR", str(HERE.parents[2] / "data" / "void")
        )
    ).expanduser()
    root.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(root / "presets.sqlite3", timeout=10)
    con.row_factory = sqlite3.Row
    try:
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("PRAGMA busy_timeout=10000")
        con.execute("""CREATE TABLE IF NOT EXISTS presets (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, version INTEGER NOT NULL,
          params TEXT NOT NULL, revision INTEGER NOT NULL, modified_at TEXT NOT NULL
        )""")
        yield con
        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()


def encode(row):
    if row is None:
        raise HTTPException(404, "Preset does not exist")
    result = dict(row)
    result["params"] = json.loads(result["params"])
    return result


def stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


@router.get("/health")
def health():
    return {
        "ok": True,
        "effect": "gantasmo_void",
        "schema_version": 1,
        "audio_engine": "frontend-audioworklet",
    }


@router.get("/schema")
def schema():
    return SCHEMA


@router.get("/factory-presets")
def factory_presets():
    return json.loads((HERE / "factory-presets.json").read_text(encoding="utf-8"))


@router.get("/presets")
def list_presets():
    with db() as con:
        rows = con.execute(
            "SELECT id,name,version,revision,modified_at FROM presets ORDER BY name COLLATE NOCASE LIMIT 1000"
        ).fetchall()
        return [dict(row) for row in rows]


@router.get("/presets/{preset_id}")
def get_preset(preset_id: UUID):
    with db() as con:
        return encode(
            con.execute(
                "SELECT * FROM presets WHERE id=?", (str(preset_id),)
            ).fetchone()
        )


@router.post("/presets", status_code=201)
def create_preset(body: PresetCreate):
    name, params, pid = clean_name(body.name), clean_params(body.params), str(uuid4())
    with db() as con:
        con.execute(
            "INSERT INTO presets VALUES (?,?,?,?,?,?)",
            (pid, name, 1, json.dumps(params, allow_nan=False), 1, stamp()),
        )
        return encode(
            con.execute("SELECT * FROM presets WHERE id=?", (pid,)).fetchone()
        )


@router.put("/presets/{preset_id}")
def update_preset(preset_id: UUID, body: PresetUpdate):
    name, params, pid = clean_name(body.name), clean_params(body.params), str(preset_id)
    with db() as con:
        cur = con.execute(
            "UPDATE presets SET name=?,params=?,revision=revision+1,modified_at=? WHERE id=? AND revision=?",
            (name, json.dumps(params, allow_nan=False), stamp(), pid, body.revision),
        )
        if cur.rowcount != 1:
            exists = con.execute("SELECT 1 FROM presets WHERE id=?", (pid,)).fetchone()
            raise HTTPException(
                409 if exists else 404,
                "Preset revision conflict" if exists else "Preset does not exist",
            )
        return encode(
            con.execute("SELECT * FROM presets WHERE id=?", (pid,)).fetchone()
        )


@router.delete("/presets/{preset_id}", status_code=204)
def delete_preset(preset_id: UUID):
    with db() as con:
        if (
            con.execute("DELETE FROM presets WHERE id=?", (str(preset_id),)).rowcount
            != 1
        ):
            raise HTTPException(404, "Preset does not exist")
    return Response(status_code=204)
