"""Local regression checks for geometry, rotated plates, supports and cache reuse."""
import base64
import math
import struct
from unittest.mock import patch

from . import engine
from .team import schedule


def check_geometry():
    a,b,c,d = (0,0,0),(1,0,0),(2,0.000001,0),(0,1,1)
    thin = [(a,b,c),(a,d,b),(b,d,c),(c,d,a)]
    assert len(engine.inspect_stl(engine.stl_bytes(thin))[0])==4
    try:
        engine.inspect_stl(engine.stl_bytes([(a,b,(2,0,0))]+thin[1:]))
    except ValueError as exc:
        assert "退化" in str(exc) and "第 1 面" in str(exc)
    else:
        raise AssertionError("collinear triangle accepted")

    original = engine.box(51.005,42,7.6)
    moved = [tuple((x+10,y-3,z+1) for x,y,z in reversed(tri)) for tri in reversed(original)]
    first,size = engine.inspect_stl(engine.stl_bytes(original))
    shifted = engine.stl_bytes(moved)
    assert engine.preflight(shifted,"mm",(first,size))["same_as_previous"]
    changed = engine.stl_bytes(engine.box(51.006,42,7.6))
    assert not engine.preflight(changed,"mm",(first,size))["same_as_previous"]
    assert not engine.same_mesh(first,first[:-1]+[first[0]])

    small,large = engine.RESOURCES
    data = engine.stl_bytes(engine.box(37.4,230.95,1))
    faces,size = engine.inspect_stl(data)
    angle,count = engine.placement(size,large)
    assert (angle,count)==(45,1) and engine.placement(size,small)[1]==0
    assert not engine.placement((37,231,211),large)[1]
    assert not engine.placement((240,240,10),large)[1]
    plate = engine.plate(faces,size,large,angle,count)
    for record in struct.iter_unpack("<12fH",plate[84:]):
        for i in (3,6,9):
            assert all(engine.EDGE<=record[i+j]<=large.bed[j]-engine.EDGE for j in (0,1))
    _,rotated = engine.inspect_stl(plate)
    assert all(math.isclose(v,w,abs_tol=1e-4) for v,w in zip(rotated,engine.footprint(size,angle)))


def check_slicer():
    warnings = engine.slicer_warnings(b"print warning: plate.stl\nLow bed adhesion, Loose extrusions",False)
    assert len(warnings)==1 and "附着" in warnings[0] and "plate.stl" not in warnings[0]
    assert not engine.slicer_warnings(b"69 => Alert if supports needed",False)
    data = engine.stl_bytes(engine.box(37.4,230.95,1))
    task = dict(quantity=1,budget=500,minutes=1440)
    item = dict(stl=base64.b64encode(data).decode(),qty=1,needed=True,done=False)
    with patch.object(engine,"SLICE_CACHE",engine.OrderedDict()):
        original = engine.plan(task,data)
        assert original["routes"][0]["angle"]==45
        supported = engine.plan(dict(task,support=True),data)
        assert supported["evaluation"]["fresh_slices"]==1
        assert supported["routes"][0]["measurements"][0]["support"]
        team = schedule(dict(task,items=[item],work=15,pickup=10))
        assert team["stats"]["cached"]==1
        assert team["best"]["batches"][0]["measurement"]["angle"]==45
        assert not team["support"]


if __name__=="__main__":
    check_geometry()
    check_slicer()
    print("Geometry, plate placement, PrusaSlicer and support cache checks passed.")
