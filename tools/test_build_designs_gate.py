"""Draw-gate read in build_designs.room_gate_check: a room render whose `source` draw failed the bench gate refuses the build; an ungated one warns."""
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_designs as bd  # noqa: E402

GENERATOR = "openrouter" + "_run.py"


def _draw(tmp_path, name, gate):
    png = tmp_path / f"{name}.png"
    png.write_bytes(b"")
    side = {"generator": GENERATOR}
    if gate is not None:
        side["gpt_gate"] = gate
    (tmp_path / f"{name}.shot.json").write_text(json.dumps(side))
    return png


def _data(*files):
    return {"designs": [{"slug": "x", "rooms": [{"file": f"assets/designs/x/room-{i}.webp", "source": str(p)} for i, p in enumerate(files)]}]}


def test_fail_refuses_the_build(tmp_path):
    p = _draw(tmp_path, "a", {"pass": False, "checks": {"occlusion": False}})
    with pytest.raises(SystemExit) as e:
        bd.room_gate_check(_data(p))
    assert "occlusion" in str(e.value)


def test_pass_and_non_draw_are_silent_and_ungated_warns(tmp_path, capsys):
    ok = _draw(tmp_path, "b", {"pass": True, "verdict": "PASS"})
    ungated = _draw(tmp_path, "c", None)
    plain = tmp_path / "d.png"
    plain.write_bytes(b"")                       # no sidecar: not a GPT draw
    states = bd.room_gate_check(_data(ok, ungated, plain))
    assert states == {"x": {"assets/designs/x/room-0.webp": "PASS", "assets/designs/x/room-1.webp": "UNASSESSED"}}
    assert "UNASSESSED" in capsys.readouterr().err


def _look(png, sha=None):
    import hashlib
    return {"by": "Julio", "reason": "landmarks unobservable; checked rows by eye on board", "draw_sha256": sha or hashlib.sha256(png.read_bytes()).hexdigest()}


def _looked_draw(tmp_path, name, gate, sha=None):
    png = _draw(tmp_path, name, gate)
    sp = tmp_path / f"{name}.shot.json"
    side = json.loads(sp.read_text())
    png.write_bytes(b"draw-bytes")
    side["gpt_gate_look"] = _look(png, sha)
    sp.write_text(json.dumps(side))
    return png


UNASS = {"pass": None, "verdict": "UNASSESSED", "checks": {"landmarks": None}}


def test_valid_look_reads_as_looked_never_pass(tmp_path, capsys):
    p = _looked_draw(tmp_path, "l1", UNASS)
    assert bd._draw_gate_of(p)[0] == "LOOKED"
    assert bd.room_gate_check(_data(p)) == {"x": {"assets/designs/x/room-0.webp": "LOOKED"}}
    assert "LOOKED (Julio)" in capsys.readouterr().err


def test_look_invalid_when_bytes_change(tmp_path):
    p = _looked_draw(tmp_path, "l2", UNASS)
    p.write_bytes(b"changed")
    assert bd._draw_gate_of(p)[0] == "UNASSESSED"


def test_regate_fail_wins_and_pass_is_pass(tmp_path):
    p = _looked_draw(tmp_path, "l3", {"pass": False, "verdict": "FAIL", "checks": {"occlusion": False}})
    assert bd._draw_gate_of(p)[0] == "FAIL"
    q = _looked_draw(tmp_path, "l4", {"pass": True, "verdict": "PASS", "checks": {}})
    assert bd._draw_gate_of(q)[0] == "PASS"
