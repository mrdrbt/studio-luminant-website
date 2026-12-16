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


# GATE-VERDICT-UNVERSIONED: a verdict is trusted only when stamped with the current gate code.
def test_gate_code_matches_the_umbrella_bench():
    pytest.importorskip("numpy")
    sys.path[:0] = [str(bd.GATE_ROOT), str(bd.GATE_ROOT / "insitu_bench")]
    import bench
    assert bd.GATE_CODE_FILES == bench.GATE_CODE_FILES
    assert bd.gate_code_current() == bench.gate_code_version()


@pytest.fixture
def cur(monkeypatch):
    monkeypatch.setattr(bd, "gate_code_current", lambda: "cur123456789")


def _stamped(tmp_path, name, gate, code):
    return _draw(tmp_path, name, dict(gate, **({"gate_code": code, "gated_at": "2026-12-16T10:00:00+03:00"} if code else {})))


def test_stale_fail_still_refuses_and_names_the_regate_command(tmp_path, cur):
    for i, code in enumerate((None, "old000000000")):
        p = _stamped(tmp_path, f"s{i}", {"pass": False, "checks": {"occlusion": False}}, code)
        with pytest.raises(SystemExit) as e:
            bd.room_gate_check(_data(p))
        msg = str(e.value)
        assert "STALE" in msg and "bench.py" in msg and f'gate-gpt "{p}"' in msg and "relief_venv" in msg


def test_current_stamped_fail_refuses_without_stale_note(tmp_path, cur):
    p = _stamped(tmp_path, "c", {"pass": False, "checks": {"occlusion": False}}, "cur123456789")
    with pytest.raises(SystemExit) as e:
        bd.room_gate_check(_data(p))
    assert "STALE" not in str(e.value)


def test_stale_pass_warns_with_command_and_current_pass_is_silent(tmp_path, cur, capsys):
    old = _stamped(tmp_path, "o", {"pass": True, "verdict": "PASS"}, None)
    assert bd.room_gate_check(_data(old))["x"]["assets/designs/x/room-0.webp"] == "PASS"
    err = capsys.readouterr().err
    assert "STALE" in err and f'gate-gpt "{old}"' in err
    ok = _stamped(tmp_path, "k", {"pass": True, "verdict": "PASS"}, "cur123456789")
    bd.room_gate_check(_data(ok))
    assert capsys.readouterr().err == ""


def test_unverifiable_gate_code_warns_and_does_not_crash(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(bd, "gate_code_current", lambda: None)
    p = _stamped(tmp_path, "u", {"pass": True, "verdict": "PASS"}, "whatever0000")
    assert bd.room_gate_check(_data(p))["x"]["assets/designs/x/room-0.webp"] == "PASS"
    assert "unverifiable" in capsys.readouterr().err


def test_block_grey_review_reads_unassessed_never_pass(tmp_path, capsys):
    """A grey furniture block left in the draw (bench info.block_grey REVIEW) is UNASSESSED, like the umbrella curator reads it."""
    p = _draw(tmp_path, "g", {"pass": True, "verdict": "PASS", "info": {"block_grey": {"level": "REVIEW", "line": "grey block left"}}})
    assert bd._draw_gate_of(p)[0] == "UNASSESSED"
