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
