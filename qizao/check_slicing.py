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
    def far(width):
        faces = engine.box(width,42.007,7.6)
        return engine.stl_bytes([tuple((x+1100,y-1100,z+500) for x,y,z in face) for face in reversed(faces)])
    near = engine.inspect_stl(engine.stl_bytes(engine.box(51.005,42.007,7.6)))
    assert engine.preflight(far(51.005),"mm",near)["same_as_previous"]
    assert not engine.preflight(far(51.006),"mm",near)["same_as_previous"]
    assert not engine.same_mesh(first,first[:-1]+[first[0]])

    small,large = engine.RESOURCES
    data = engine.stl_bytes(engine.box(37.4,230.95,1))
    faces,size = engine.inspect_stl(data)
    angle,count = engine.placement(size,large)
    assert (angle,count)==(45,1) and engine.placement(size,small)[1]==0
    assert engine.placement((166.2,9.95,10),small)==(53,1)
    assert not engine.placement((37,231,211),large)[1]
    assert not engine.placement((240,240,10),large)[1]
    plate = engine.plate(faces,size,large,angle,count)
    for record in struct.iter_unpack("<12fH",plate[84:]):
        for i in (3,6,9):
            assert all(engine.EDGE<=record[i+j]<=large.bed[j]-engine.EDGE for j in (0,1))
    _,rotated = engine.inspect_stl(plate)
    assert all(math.isclose(v,w,abs_tol=1e-4) for v,w in zip(rotated,engine.footprint(size,angle)))


def check_partitions():
    assert engine.print_cost(27070,9,[42.1,59.0,42.1])==96.32
    assert engine.print_cost(27066,9,[143.2])==96.30
    small = engine.RESOURCES[0]
    data = engine.stl_bytes(engine.box(15,15,5))
    task = dict(quantity=2,budget=2.5,minutes=82,unavailable=["large"])
    # Full plate costs 3.00. Two smaller plates cost 2.40 together, with a 5-min change.
    def measure(exe,scratch,stl,*args,**kwargs):
        n = (len(stl)-84)//(12*50)
        return dict(seconds=n*900,grams={1:1,2:5}[n]),False
    with patch.object(engine,"measure_plate",measure),patch.object(engine,"slicer_path",return_value=str(engine.PROFILE)):
        result = engine.plan(task,data)
        chosen = next(r for r in result["candidates"] if r["id"]==result["recommended"])
        assert chosen["id"]=="small-early-1-1" and chosen["cost"]==2.4
        assert chosen["upper_minutes"]==small.queue[1]+small.setup+35
        assert not engine.plan(dict(task,minutes=chosen["upper_minutes"]-1),data)["recommended"]
        standard = engine.plan(dict(task,budget=3),data)
        assert standard["recommended"]=="small" and standard["evaluation"]["fresh_slices"]==1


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
    check_partitions()
    check_slicer()
    print("Geometry, plate placement, PrusaSlicer and support cache checks passed.")
