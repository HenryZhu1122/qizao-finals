"""Bounded STL inspection, real plate slicing and delivery planning."""

from collections import Counter, OrderedDict
from dataclasses import dataclass
from datetime import datetime, timedelta
from fractions import Fraction
from hashlib import sha256
from itertools import product
from pathlib import Path
import json
import math
import os
import re
import shutil
import struct
import subprocess
import tempfile
import time
from threading import Lock
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from datetime import timezone

try:
    SHANGHAI = ZoneInfo("Asia/Shanghai")
except ZoneInfoNotFoundError:
    SHANGHAI = timezone(timedelta(hours=8), "Asia/Shanghai")

MAX_BYTES = 2 * 1024 * 1024
MAX_FACES = 20_000
STL_UNITS = {"mm": 1, "cm": 10, "in": 25.4}
EDGE = 6
GAP = 8
ROOT = Path(__file__).resolve().parent
PROFILE = ROOT / "pla-demo.ini"
MATERIAL_PRICE = 0.20
SLICE_CACHE = OrderedDict()
SLICE_CACHE_LOCK = Lock()


@dataclass(frozen=True)
class Resource:
    id: str
    name: str
    bed: tuple[int, int, int]
    hourly: int
    setup: int
    queue: tuple[int, int]
    speed: tuple[int, int, int, int]


RESOURCES = (
    Resource("small", "样机 A · 小幅面", (120, 160, 130), 4, 12, (15, 35), (45,30,65,40)),
    Resource("large", "样机 B · 大幅面高速", (220, 220, 210), 9, 15, (20, 55), (95,65,125,85)),
)


def load_resources():
    """Load operator-verified profiles when a workshop is ready for a pilot."""
    path = os.environ.get("QIZAO_RESOURCES")
    if not path:
        return RESOURCES, "演示设备、价格和排队假设"
    try:
        content = json.loads(Path(path).read_text(encoding="utf-8"))
        source = content["source"]
        if not isinstance(source,str) or not 1 <= len(source.strip()) <= 120:
            raise ValueError()
        rows = [Resource(row["id"],row["name"],tuple(row["bed"]),row["hourly"],row["setup"],
                         tuple(row["queue"]),tuple(row["speed"])) for row in content["resources"]]
        if {row.id for row in rows} != {"small","large"} or len(rows)!=2:
            raise ValueError()
        for row in rows:
            if not isinstance(row.name,str) or not 1 <= len(row.name) <= 32:
                raise ValueError()
            if len(row.bed)!=3 or any(type(v) is not int or not 30<=v<=600 for v in row.bed):
                raise ValueError()
            if len(row.speed)!=4 or any(type(v) is not int or not 5<=v<=250 for v in row.speed):
                raise ValueError()
            if len(row.queue)!=2 or any(type(v) is not int or not 0<=v<=1440 for v in row.queue):
                raise ValueError()
            if row.queue[0]>row.queue[1] or type(row.hourly) is not int or not 0<=row.hourly<=200:
                raise ValueError()
            if type(row.setup) is not int or not 0<=row.setup<=120:
                raise ValueError()
    except (TypeError, KeyError, OSError, ValueError):
        raise RuntimeError("加工设备配置无效。") from None
    return tuple(rows), source.strip()


def ascii_stl_facets(data):
    source = data.decode("ascii")
    blocks = re.finditer(
        r"(?im)^[ \t]*solid(?:[ \t][^\r\n]*)?\r?\n([\s\S]*?)^[ \t]*endsolid(?:[ \t][^\r\n]*)?(?=\r?$)",source
    )
    records = []
    end = 0
    for block in blocks:
        if source[end:block.start()].strip():
            raise ValueError()
        records.append(block[1].split())
        end = block.end()
    if records:
        if source[end:].strip():
            raise ValueError()
    else:
        tokens = source.split()
        words = [word.lower() for word in tokens]
        if not words or words[0]!="solid":
            raise ValueError()
        first, last = words.index("facet"), words.index("endsolid")
        if first>=last or any(word in ("facet","endsolid") for word in words[last+1:]):
            raise ValueError()
        records.append(tokens[first:last])
    faces = []
    for tokens in records:
        if not tokens or len(tokens)%21 or len(faces)+len(tokens)//21>MAX_FACES:
            raise ValueError()
        for idx in range(0,len(tokens),21):
            t = tokens[idx:idx+21]
            if [t[i].lower() for i in (0,1,5,6,7,11,15,19,20)] != [
                "facet","normal","outer","loop","vertex","vertex","vertex","endloop","endfacet"
            ]:
                raise ValueError()
            faces.append(tuple(tuple(map(float,t[i:i+3])) for i in (8,12,16)))
    return faces


class NormalizedMesh(list):
    """Keep the original binary STL precision after removing its offset."""
    resolution = 0.0


def inspect_stl(data, unit="mm"):
    if not isinstance(unit, str) or unit not in STL_UNITS:
        raise ValueError("请选择 STL 导出单位：毫米、厘米或英寸。")
    scale = STL_UNITS[unit]
    if not 0 < len(data) <= MAX_BYTES:
        raise ValueError("STL 文件应小于 2 MiB。")
    count = int.from_bytes(data[80:84], "little")
    binary = len(data) >= 84 and len(data) == 84 + 50 * count
    if binary:
        if not 1 <= count <= MAX_FACES:
            raise ValueError("STL 三角形数量须在 1—20,000 之间。")
        facets = [tuple(record[i:i+3] for i in (3, 6, 9))
                  for record in (struct.unpack_from("<12fH", data, 84 + i * 50) for i in range(count))]
    else:
        try:
            facets = ascii_stl_facets(data)
        except ValueError:
            raise ValueError("无法读取该文件，请重新导出为二进制或标准 ASCII STL。") from None

    if any(not math.isfinite(v) or abs(v * scale) > 100_000
           for face in facets for point in face for v in point):
        raise ValueError("模型包含非法或过大的坐标，请检查单位。")
    if scale != 1:
        facets = [tuple(tuple(v * scale for v in point) for point in face) for face in facets]
    edges = Counter()
    for index,face in enumerate(facets,1):
        # Rounding for edge matching can turn thin, valid facets into lines.
        a,b,c = face
        u = [b[i] - a[i] for i in range(3)]
        v = [c[i] - a[i] for i in range(3)]
        if math.hypot(*(u[i-2]*v[i-1] - u[i-1]*v[i-2] for i in range(3))) < 1e-10:
            raise ValueError(f"网格包含退化三角面（第 {index} 面）。请在建模软件中修复后重新导出。")
        a,b,c = (tuple(round(v, 5) for v in point) for point in face)
        for edge in [(a,b),(b,c),(c,a)]:
            edges[edge] += 1
    bad = sum(1 for (a,b), n in edges.items() if n != 1 or edges.get((b,a)) != 1)
    if bad:
        raise ValueError(f"发现 {bad} 条异常有向边，网格可能有开口、重复面或法线方向不一致。")
    axes = tuple(zip(*(point for face in facets for point in face)))
    lo, hi = [min(axis) for axis in axes], [max(axis) for axis in axes]
    size = tuple(b-a for a,b in zip(lo,hi))
    if min(size) < 0.2:
        raise ValueError("至少一个外形尺寸不足 0.2 mm。请核对 STL 导出单位。")
    normalized = NormalizedMesh(tuple(tuple(v-lo[i] for i,v in enumerate(point)) for point in face)
                                for face in facets)
    if binary:
        # Normalization subtracts two rounded float32 values per coordinate.
        extent = max(map(abs, lo+hi))/scale
        normalized.resolution = math.ldexp(scale, math.frexp(extent)[1]-24)
    return normalized, size


def stl_bytes(faces):
    out = bytearray(b"Qizao STL".ljust(80, b"\0") + struct.pack("<I", len(faces)))
    for face in faces:
        out.extend(struct.pack("<12fH", 0, 0, 0, *(v for point in face for v in point), 0))
    return bytes(out)


def footprint(size, angle):
    """Conservative bounds of the input rectangle rotated around Z."""
    w,d = size[:2]
    if angle in (0,90):
        return (w,d) if angle==0 else (d,w)
    s,c = math.sin(math.radians(angle)),math.cos(math.radians(angle))
    return w*c+d*s,w*s+d*c


def placement(size, resource):
    """Keep the original axis-aligned choice whenever it fits."""
    if size[2] > resource.bed[2]:
        return 0,0
    for angles in ((0,90),(45,30,60,15,75),range(1,90)):
        options = [(a,math.prod(grid(footprint(size,a),resource.bed))) for a in angles]
        angle,capacity = max(options,key=lambda pair:pair[1])
        if capacity:
            return angle,capacity
    return 0,0


def mesh_signature(faces):
    """0.01 mm bins for digest-only clients. Suppress float32 noise near half steps."""
    def triangle(face):
        return tuple(sorted(tuple(round(round(x,4)*100) for x in point) for point in face))
    digest = sha256()
    for face in sorted(map(triangle,faces)):
        for point in face:
            digest.update(struct.pack("<3q",*point))
    return digest.hexdigest()


def same_mesh(first, second, tolerance=None):
    """Match normalized vertices, then check every triangle including multiplicity."""
    if len(first)!=len(second):
        return False
    if tolerance is None:
        resolution = sum(getattr(mesh,"resolution",0) for mesh in (first,second))
        tolerance = max(0.00005,min(0.00025,math.sqrt(3)*resolution))
    if all(math.dist(p,q)<=tolerance for a,b in zip(first,second) for p,q in zip(a,b)):
        return True
    # A float32 translation can move a vertex across a rounding boundary.
    # Search adjacent cells, checking actual distances rather than cell equality.
    def cell(p):
        return tuple(math.floor(v/tolerance) for v in p)

    cells = {}
    for tri in first:
        for p in tri:
            cells.setdefault(cell(p),set()).add(p)
    matched = {}
    for p in {p for tri in second for p in tri}:
        x,y,z = cell(p)
        if p in cells.get((x,y,z),()):
            matched[p] = p
            continue
        nearby = (q for dx,dy,dz in product((-1,0,1),repeat=3)
                  for q in cells.get((x+dx,y+dy,z+dz),()))
        nearest = min(nearby,key=lambda q: math.dist(p,q),default=None)
        if nearest is None or math.dist(p,nearest)>tolerance:
            return False
        matched[p] = nearest
    return (Counter(tuple(sorted(tri)) for tri in first) ==
            Counter(tuple(sorted(matched[p] for p in tri)) for tri in second))


def center_opening(faces, size):
    """Measure a local X gap only where the centre is flanked by two solid walls."""
    width, depth, height = size
    widths = []
    for fraction in (0.25, 0.5, 0.75):
        y, z = depth / 2, height * fraction
        hits = []
        for a, b, c in faces:
            # Barycentric intersection of the X ray with the triangle's YZ projection.
            by, bz = b[1]-a[1], b[2]-a[2]
            cy, cz = c[1]-a[1], c[2]-a[2]
            det = by*cz - bz*cy
            if abs(det) < 1e-12:
                continue
            u = ((y-a[1])*cz - (z-a[2])*cy) / det
            v = (by*(z-a[2]) - bz*(y-a[1])) / det
            if min(u, v, 1-u-v) >= -1e-9:
                x = a[0] + u*(b[0]-a[0]) + v*(c[0]-a[0])
                hits.append((round(x, 5), det > 0))
        # Merge coincident hits on shared triangle edges. Reject tangencies.
        crossings = sorted(set(hits))
        if len(crossings) != 4 or len({x for x, _ in crossings}) != 4:
            return None
        if any(left[1] == right[1] for left, right in zip(crossings, crossings[1:])):
            return None
        left, right = crossings[1][0], crossings[2][0]
        if not left < width/2 < right:
            return None
        widths.append(round(right-left, 4))
    return {"widths_mm": widths, "min_mm": min(widths)}


def preflight(data, unit, previous=None):
    faces, size = inspect_stl(data, unit)
    resources, _ = load_resources()
    # Cap the preview payload independently of the mesh used for slicing.
    stride = math.ceil(len(faces) / 500)
    suggestions = []
    if unit=="mm" and max(size)<5:
        for alternative in ("cm","in"):
            scaled = tuple(dimension*STL_UNITS[alternative] for dimension in size)
            if any(placement(scaled,r)[1] for r in resources):
                suggestions.append({"unit":alternative,"size":scaled})
    devices = []
    for r in resources:
        angle,count = placement(size,r)
        devices.append({"name":r.name,"fits":bool(count),"angle":angle})
    return {"size":size, "faces":len(faces), "unit":unit, "preview":faces[::stride],
            "geometry_sha256":mesh_signature(faces),
            "same_as_previous":previous is not None and same_mesh(previous[0],faces),
            "previous_opening":center_opening(*previous) if previous is not None else None,
            "opening":center_opening(faces,size),
            "unit_alternatives":suggestions,
            "devices":devices}


def box(x, y, z):
    points = tuple(product((0, x), (0, y), (0, z)))
    quads = [(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
    return [tuple(points[q[i]] for i in tri) for q in quads for tri in [(0,1,2),(0,2,3)]]


def demo_stl():
    # A connected base + raised lip drawn as an extruded L polygon.
    points = [(0,0),(142,0),(142,2.8),(18,2.8),(18,15),(0,15)]
    triangles = [(0,1,2),(0,2,3),(0,3,4),(0,4,5)]
    lower = [(x,0,z) for x,z in points]
    upper = [(x,37,z) for x,z in points]
    faces = [tuple(lower[i] for i in t) for t in triangles]
    faces.extend(tuple(upper[i] for i in reversed(t)) for t in triangles)
    for i in range(len(points)):
        j = (i+1) % len(points)
        faces.extend([(lower[j],lower[i],upper[i]), (lower[j],upper[i],upper[j])])
    return stl_bytes(faces)


def slicer_path():
    configured = os.environ.get("QIZAO_SLICER")
    if configured:
        return str(Path(configured).resolve()) if Path(configured).is_file() else None
    local = ROOT.parent / "tmp/qizao-tools/prusa/PrusaSlicer-2.9.4/prusa-slicer-console.exe"
    return (str(local) if local.is_file() else
            shutil.which("prusa-slicer-console") or shutil.which("prusa-slicer"))


def grid(size, bed):
    return tuple(max(0, int((b - 2*EDGE + GAP) // (w + GAP))) for w,b in zip(size[:2],bed[:2]))


def plate(faces, size, resource, angle, n):
    w,d = footprint(size,angle)
    nx,ny = grid((w,d), resource.bed)
    if n<1 or n>nx*ny or size[2]>resource.bed[2]:
        raise ValueError("样盘超过设备预留边距后的构建空间。")
    if angle==90:
        faces = [tuple((size[1]-y,x,z) for x,y,z in face) for face in faces]
    elif angle:
        s,c = math.sin(math.radians(angle)),math.cos(math.radians(angle))
        faces = [tuple((x*c+(size[1]-y)*s,x*s+y*c,z) for x,y,z in face) for face in faces]
    output = []
    for i in range(n):
        dx,dy = EDGE + i%nx*(w+GAP), EDGE + i//nx*(d+GAP)
        output.extend(tuple((x+dx,y+dy,z) for x,y,z in face) for face in faces)
    return stl_bytes(output)


def support_setting(payload):
    support = payload.get("support",False)
    if type(support) is not bool:
        raise ValueError("请确认是否启用自动支撑。")
    return support


def slicer_warnings(output, support):
    """Translate PrusaSlicer warnings, never forward file names or CLI output."""
    text = output.decode("utf-8",errors="replace").lower()
    issues = [label for term,label in (
        ("collapsing overhang","悬垂可能塌陷"),("low bed adhesion","底板附着不足"),
        ("loose extrusions","悬空挤出"),("long bridging extrusions","桥接跨度大"),
        ("floating bridge anchors","桥接端点悬空")) if term in text]
    if issues or "print stability issues" in text or "consider enabling supports" in text:
        risk = "、".join(issues) or "打印稳定性风险"
        advice = "已启用自动支撑，仍需检查朝向和附着。" if support else "请检查朝向，尝试开启自动支撑后重算。"
        if "enabling brim" in text:
            advice += "请与工坊核对是否需要加裙边（Brim）。"
        return ["切片警告："+risk+"。"+advice]
    return ["切片器报告了其他警告，请先与工坊复核切片。"] if "print warning:" in text else []


def slice_plate(exe, scratch, stl, resource, timeout=22, support=False):
    shape = f"0x0,{resource.bed[0]}x0,{resource.bed[0]}x{resource.bed[1]},0x{resource.bed[1]}"
    model = scratch / "plate.stl"
    output = scratch / "plate.gcode"
    output.unlink(missing_ok=True)
    model.write_bytes(stl)
    try:
        result = subprocess.run([
            exe, "--datadir", str(scratch / "settings"), "--load", str(PROFILE),
            *(["--support-material"] if support else []),
            "--bed-shape", shape, "--max-print-height", str(resource.bed[2]), "--dont-arrange",
            *[arg for k,v in zip(("perimeter-speed","external-perimeter-speed","infill-speed","solid-infill-speed"),
                                 resource.speed) for arg in ("--"+k,str(v))],
            "--export-gcode", "--output", str(output), str(model),
        ], cwd=scratch, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if result.returncode or not output.is_file():
            raise RuntimeError("切片器未生成有效结果，请检查模型或切片器安装。")
        gcode = output.read_bytes()
        if b";LAYER_CHANGE" not in gcode:
            raise RuntimeError("切片结果缺少可识别的打印层。")
        footer = gcode[-80_000:].decode("ascii", errors="replace")
        times = re.search(r"^; estimated printing time \(normal mode\) = (.+)$", footer, re.M)
        grams = re.search(r"^; filament used \[g\] = ([\d.]+)", footer, re.M)
        identity = re.search(r"generated by (PrusaSlicer [^\r\n]+?) on ", gcode[:1000].decode("ascii", errors="replace"))
        if not times or not grams or not identity:
            raise RuntimeError("切片结果缺少时间、材料或版本元数据。")
        units = {"d":86400,"h":3600,"m":60,"s":1}
        seconds = sum(int(num)*units[unit] for num,unit in re.findall(r"(\d+)([dhms])",times[1]))
        if not seconds or not float(grams[1]):
            raise RuntimeError("切片结果未产生可用工时或材料用量。")
        return {"seconds":seconds, "grams":float(grams[1]), "engine":identity[1],
                "support":support,"warnings":slicer_warnings(result.stdout,support),
                "plate_sha256":sha256(stl).hexdigest(), "gcode_sha256":sha256(gcode).hexdigest(),
                "profile_sha256":sha256(PROFILE.read_bytes()).hexdigest()}
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("单次切片超时，请尝试较简单的模型。") from exc


def measure_plate(exe, scratch, stl, resource, identity, timeout, support=False):
    key = (identity,sha256(stl).digest(),resource.bed,resource.speed,support)
    with SLICE_CACHE_LOCK:
        if key in SLICE_CACHE:
            SLICE_CACHE.move_to_end(key)
            return SLICE_CACHE[key], True
    measured = slice_plate(exe,scratch,stl,resource,timeout=timeout,support=support)
    with SLICE_CACHE_LOCK:
        SLICE_CACHE[key] = measured
        SLICE_CACHE.move_to_end(key)
        if len(SLICE_CACHE)>128:
            SLICE_CACHE.popitem(last=False)
    return measured, False


def recovery_status(payload, quantity):
    progress = payload.get("progress")
    if progress is None:
        return None
    if not isinstance(progress,dict):
        raise ValueError("加工进度格式无效。")
    accepted, spent = progress.get("accepted"), progress.get("spent")
    if type(accepted) is not int or not 0 <= accepted <= quantity:
        raise ValueError("已验收数量须在 0 到总件数之间。")
    if type(spent) not in (int,float) or not math.isfinite(spent) or not 0 <= spent <= 10_000:
        raise ValueError("请核对已发生的费用。")
    ready = progress.get("ready_in",{})
    if not isinstance(ready,dict) or set(ready)-{"small","large"} or any(
        type(v) is not int or not 0 <= v <= 1440 for v in ready.values()
    ):
        raise ValueError("设备恢复前剩余时间须在 0—1440 分钟之间。")
    return {"accepted":accepted,"spent":round(spent,2),"ready_in":ready,"remaining":quantity-accepted}


def conditions(payload):
    quantity = payload.get("quantity")
    budget, minutes = payload.get("budget"), payload.get("minutes")
    if type(quantity) is not int or not 1 <= quantity <= 16:
        raise ValueError("数量须为 1—16 的整数。")
    recovery = recovery_status(payload,quantity)
    if type(budget) not in (int,float) or not math.isfinite(budget) or not 0 < budget <= 10_000:
        raise ValueError("请填写 0—10000 元之间的有效预算。")
    if type(minutes) is not int or not 1 <= minutes <= 10_080:
        raise ValueError("剩余时间须为 1—10080 分钟。")
    unavailable = payload.get("unavailable", [])
    if not isinstance(unavailable,list) or any(r not in ("small","large") for r in unavailable):
        raise ValueError("资源状态不合法。")
    delay = payload.get("delay", 0)
    delays = payload.get("delays", {"small":delay,"large":delay})
    if not isinstance(delays,dict) or set(delays)-{"small","large"} or any(
        type(v) is not int or not 0 <= v <= 1440 for v in delays.values()
    ):
        raise ValueError("新增排队延迟须为 0—1440 分钟。")
    milestone = payload.get("milestone")
    if milestone is not None:
        if not isinstance(milestone,dict):
            raise ValueError("首批要求须包含件数和剩余分钟。")
        pieces, due = milestone.get("pieces"), milestone.get("minutes")
        if type(pieces) is not int or not 1 <= pieces < quantity:
            raise ValueError("首批件数须大于零且小于总件数。")
        fulfilled = recovery and recovery["accepted"] >= pieces
        if not fulfilled and (type(due) is not int or not 1 <= due <= minutes):
            raise ValueError("首批时限须在总交付时限之内。")
        milestone = {"pieces":pieces,"minutes":None if fulfilled else due}
    parallel = payload.get("parallel",False)
    if not isinstance(parallel,bool):
        raise ValueError("请确认是否可以并行使用两台设备。")
    return quantity, budget, minutes, sorted(set(unavailable)), delays, milestone, parallel, recovery


def frontier(rows, keys):
    """Retain one deterministic representative per non-dominated objective vector."""
    unique = {}
    for row in rows:
        unique.setdefault(tuple(row[key] for key in keys),row)
    return [row for values,row in unique.items() if not any(
        other != values and all(a<=b for a,b in zip(other,values)) for other in unique)]


def alternatives(routes, budget, minutes, milestone):
    rows = [{"id":r["id"], "extra_minutes":max(0,r["upper_minutes"]-minutes),
             "extra_budget":round(max(0,r["cost"]-budget),2),
             "extra_first_minutes":max(0,r["first_upper"]-milestone["minutes"]) if milestone else 0}
            for r in routes]
    return sorted(frontier(rows,("extra_minutes","extra_budget","extra_first_minutes")),
                  key=lambda r:(r["extra_minutes"],r["extra_budget"],r["extra_first_minutes"]))


def print_cost(seconds, hourly, weights):
    """Round once per device job, to the nearest cent with ties to even."""
    grams = sum(Fraction(str(weight)) for weight in weights)
    return round(Fraction(seconds*hourly,36) + grams*Fraction(str(MATERIAL_PRICE))*100)/100


def make_track(resource, angle, plate_sizes, measurements, delay, earliest_ready, hold=0):
    queue = [max(q,earliest_ready)+delay for q in resource.queue]
    offset = resource.setup
    batches = []
    seconds = 0
    grams = 0
    for pieces in plate_sizes:
        measured = measurements[pieces]
        start = offset + seconds/60
        seconds += measured["seconds"]
        grams += measured["grams"]
        batches.append({"pieces":pieces,"seconds":measured["seconds"],
                        "earliest_start":round(queue[0]+start,4),
                        "latest_start":round(queue[1]+start,4),
                        "earliest_end":math.ceil(queue[0]+offset+seconds/60),
                        "latest_end":math.ceil(queue[1]+offset+seconds/60)})
        offset += 5 + (hold if len(batches)==1 else 0)
    count = Counter(plate_sizes)
    return {"id":resource.id,"name":resource.name,"angle":angle,"plates":len(batches),
            "quantity":sum(plate_sizes),"per_plate":max(plate_sizes),"bed":resource.bed,
            "machine_seconds":seconds,"grams":round(grams,2),
            "cost":print_cost(seconds,resource.hourly,(measurements[n]["grams"] for n in plate_sizes)),
            "setup_minutes":offset-5,"queue":queue,"hourly":resource.hourly,"speed_mm_s":resource.speed,
            "lower_minutes":batches[-1]["earliest_end"],"upper_minutes":batches[-1]["latest_end"],
            "measurements":[{"pieces":n,"repeats":repeats,**measurements[n]} for n,repeats in count.items()],
            "batches":batches}


def milestone_time(tracks, pieces, end):
    total = 0
    batches = sorted((b[end],b["pieces"]) for track in tracks for b in track["batches"])
    for minute, quantity in batches:
        total += quantity
        if total >= pieces:
            return minute
    raise RuntimeError("首批计划的件数不足。")


def make_route(tracks, budget, minutes, milestone, spent, flexible=False):
    earliest = max(t["lower_minutes"] for t in tracks)
    latest = max(t["upper_minutes"] for t in tracks)
    remaining_cost = round(sum(t["cost"] for t in tracks),2)
    cost = round(remaining_cost+spent,2)
    first_lower = milestone_time(tracks,milestone["pieces"],"earliest_end") if milestone else None
    first_upper = milestone_time(tracks,milestone["pieces"],"latest_end") if milestone else None
    missed = cost>budget or earliest>minutes or bool(milestone and first_lower>milestone["minutes"])
    uncertain = latest>minutes or bool(milestone and first_upper>milestone["minutes"])
    reasons = []
    if cost>budget:
        reasons.append(f"估算超预算 ¥{cost-budget:.2f}")
    if latest>minutes:
        reasons.append(f"按排队上界，全部交付晚 {latest-minutes} 分钟")
    if milestone and first_upper>milestone["minutes"]:
        reasons.append(f"按排队上界，首批交付晚 {first_upper-milestone['minutes']} 分钟")
    if len(tracks)==1:
        route_id = tracks[0]["id"]
        display = tracks[0]["name"]
        old_fields = tracks[0].copy()
    else:
        route_id = "parallel-"+"-".join(str(t["quantity"]) for t in tracks)
        display = "双机分单 · "+" + ".join(f"{t['quantity']} 件" for t in tracks)
        old_fields = {}
    # Keep the original route ID format for clients comparing plate sequences.
    if any(t["first_plate_variant"] for t in tracks):
        route_id += "-early-"+"_".join("-".join(str(b["pieces"]) for b in t["batches"]) for t in tracks)
        display += " · 灵活分盘" if flexible else " · 提前开小盘"
    return {**old_fields,"id":route_id,"name":display,"tracks":tracks,
            "warnings":list(dict.fromkeys(t["name"]+" · "+w for t in tracks
                for m in t["measurements"] for w in m.get("warnings",[]))),
            "plates":sum(t["plates"] for t in tracks),"machine_seconds":sum(t["machine_seconds"] for t in tracks),
            "grams":round(sum(t["grams"] for t in tracks),2),"cost":cost,"remaining_cost":remaining_cost,
            "lower_minutes":earliest,"upper_minutes":latest,"first_lower":first_lower,"first_upper":first_upper,
            "outcome":"blocked" if missed else "uncertain" if uncertain else "fits","reasons":reasons}


def delay_margins(route, deadline, milestone):
    """Extra whole queue minutes tolerated on each device individually."""
    if route["outcome"] != "fits":
        return {}
    margins = {}
    for track in route["tracks"]:
        margin = deadline - track["upper_minutes"]
        if milestone:
            first_deadline = milestone["minutes"]
            remaining = milestone["pieces"] - sum(
                batch["pieces"] for other in route["tracks"] if other is not track
                for batch in other["batches"] if batch["latest_end"] <= first_deadline
            )
            for batch in track["batches"]:
                if remaining <= 0:
                    break
                remaining -= batch["pieces"]
                if remaining <= 0:
                    margin = min(margin, first_deadline - batch["latest_end"])
        margins[track["id"]] = margin
    return margins


def sequence_routes(track_options, budget, minutes, milestone, spent, flexible=False):
    candidates = [make_route(tracks,budget,minutes,milestone,spent,flexible) for tracks in product(*track_options)]
    if flexible:
        return candidates
    if not milestone:
        return candidates[:1]
    standard = [route for route in candidates if "-early-" not in route["id"]]
    normal = min(standard,key=lambda r:(r["first_upper"],r["first_lower"]),default=None)
    if normal:
        candidates = [normal]+[r for r in candidates if "-early-" in r["id"]]
    return frontier(candidates,("cost","upper_minutes","first_upper","lower_minutes","first_lower"))


def plate_sequences(count, measured):
    """All ordered partitions of a small batch using measured plate sizes."""
    if not count:
        yield ()
    for size in measured:
        if size<=count:
            for tail in plate_sequences(count-size,measured):
                yield (size,*tail)


def assignment_routes(devices, quantity, hold, delays, ready, parallel, budget, minutes, milestone, spent, flexible=False):
    # Precompute each assignment on measured plate sizes. Alternate full/tail ordering
    # covers either side of the first-delivery choice without changing total workload.
    assignments = {}
    for key,(resource,angle,maximum,measures) in devices.items():
        by_quantity = {}
        for count in range(1,quantity+1):
            if (hold or not parallel) and count != quantity:
                continue
            full,tail = divmod(count,maximum)
            sizes = [maximum]*full+([tail] if tail else [])
            orders = {tuple(sizes):False}
            if flexible:
                orders = {seq:True for seq in plate_sequences(count,measures) if not hold or seq[0]==1}
            elif hold:
                later, tail = divmod(count-1,maximum)
                orders = {(1,*([maximum]*later),*([tail] if tail else [])):False}
            elif milestone:
                if full and tail:
                    orders[(tail,*([maximum]*full))] = False
                for early in range(1,min(count,maximum)):
                    later_full,later_tail = divmod(count-early,maximum)
                    order = (early,*([maximum]*later_full),*([later_tail] if later_tail else []))
                    orders.setdefault(order,True)
            tracks = []
            for order,variant in orders.items():
                if all(n in measures for n in order):
                    args = (measures,delays.get(key,0),ready.get(key,0))
                    track = make_track(resource,angle,order,*args,hold=hold)
                    if hold and all(n in measures for n in sizes):
                        bulk = make_track(resource,angle,sizes,*args)
                        track["fit_comparison"] = {
                            "bulk_first":sizes[0], "bulk_minutes":bulk["upper_minutes"],
                            "bulk_cost":bulk["cost"], "held_back":sizes[0]-1,
                            "extra_minutes":track["upper_minutes"]-bulk["upper_minutes"],
                            "extra_cost":round(track["cost"]-bulk["cost"],2)}
                    track["first_plate_variant"] = variant
                    tracks.append(track)
            if tracks:
                by_quantity[count] = tracks
        assignments[key] = by_quantity
    singles = [route for choices in assignments.values() if quantity in choices
               for route in sequence_routes([choices[quantity]],budget,minutes,milestone,spent,flexible)]
    splits = []
    if parallel and set(assignments)=={"small","large"}:
        for count in range(1,quantity):
            a = assignments["small"].get(count)
            b = assignments["large"].get(quantity-count)
            if a and b:
                splits.extend(sequence_routes([a,b],budget,minutes,milestone,spent,flexible))
    return singles,splits


def plan(payload, data, previous_faces=None):
    support = support_setting(payload)
    total,budget,minutes,unavailable,delays,requested_milestone,parallel,recovery = conditions(payload)
    quantity = recovery["remaining"] if recovery else total
    hold = payload.get("fit_minutes",0)
    if type(hold) is not int or not 0 <= hold <= 240:
        raise ValueError("试装预留须为 1—240 分钟，关闭时为 0。")
    if hold:
        if quantity < 2:
            raise ValueError("剩余不足两件，无需分盘试装。")
        parallel = False
    spent = recovery["spent"] if recovery else 0
    ready = recovery["ready_in"] if recovery else {}
    milestone = requested_milestone
    if recovery and requested_milestone:
        missing_first = requested_milestone["pieces"]-recovery["accepted"]
        milestone = {"pieces":missing_first,"minutes":requested_milestone["minutes"]} if missing_first > 0 else None
    unit = payload.get("unit","mm")
    faces,size = inspect_stl(data,unit)
    geometry = mesh_signature(faces)
    if (same_mesh(previous_faces,faces) if previous_faces is not None else
            geometry == payload.get("previous_geometry")):
        raise ValueError("两版三角网格相同。请确认 CAD 已保存修改，再导出新版 STL。")
    exe = slicer_path()
    if quantity and not exe:
        raise RuntimeError("未找到 PrusaSlicer。请安装或通过 QIZAO_SLICER 指定可执行文件。")
    resources,source = load_resources()
    trace = [{"tool":"inspect_stl","detail":f"{len(faces)} 个三角面通过边配对检查"}]
    if hold:
        trace.append({"tool":"fit_check","detail":f"首盘限 1 件，另留 {hold} 分钟试装，确认通过后才可继续同机加工"})
    if recovery:
        trace.append({"tool":"reconcile_progress","detail":
                      f"已验收 {recovery['accepted']}/{total} 件，剩余 {quantity} 件，已发生费用 ¥{spent:.2f}"})
    devices = {}
    failures = []
    search_started = time.monotonic()
    incomplete = False
    identity = (exe,Path(exe).stat().st_mtime_ns,sha256(PROFILE.read_bytes()).digest()) if quantity else None
    measured_count = reused_count = 0
    with tempfile.TemporaryDirectory(prefix="qizao-") as temp:
        scratch = Path(temp)
        attempted = set()

        def measure_sizes(resource, angle, measures, required_sizes):
            nonlocal incomplete, measured_count, reused_count
            for count in required_sizes:
                remaining = 55-(time.monotonic()-search_started)
                if remaining<=0:
                    incomplete = True
                    break
                attempted.add((resource.id,count))
                try:
                    measured, reused = measure_plate(exe,scratch,plate(faces,size,resource,angle,count),resource,
                                                     identity,timeout=min(22,remaining),support=support)
                except RuntimeError as exc:
                    incomplete = True
                    failures.append({"resource":resource.id,"name":resource.name,"reason":f"{count} 件样盘：{exc}"})
                    continue
                measures[count] = measured
                reused_count += reused
                measured_count += not reused
                operation = "复用已测" if reused else "实际切片"
                trace.append({"tool":"reuse_slice" if reused else "prusa_slice","detail":
                              f"{operation} · {resource.name} · {count} 件样盘 · {measured['seconds']} 秒 · {measured['grams']} g"})

        for resource in resources if quantity else ():
            if resource.id in unavailable:
                failures.append({"resource":resource.id,"name":resource.name,"reason":"本次任务中停用"})
                continue
            angle,capacity = placement(size,resource)
            trace.append({"tool":"check_resource","detail":
                          f"{resource.name} · 旋转 {angle}° 可摆 {capacity} 件" if capacity else
                          f"{resource.name} · 已检查水平、垂直及对角摆放，均超出构建空间"})
            if not capacity:
                failures.append({"resource":resource.id,"name":resource.name,"reason":"模型超出预留边距后的构建空间"})
                continue
            per_plate = min(capacity,quantity,max(1,MAX_FACES//len(faces)))
            remainder = quantity%per_plate
            required_sizes = dict.fromkeys([per_plate]+([remainder] if remainder else []))
            if hold:
                required_sizes[1] = None
                if (quantity-1)%per_plate:
                    required_sizes[(quantity-1)%per_plate] = None
            elif parallel or milestone:
                required_sizes.update(dict.fromkeys(range(1,per_plate+1)))
            measures = {}
            measure_sizes(resource,angle,measures,required_sizes)
            devices[resource.id] = (resource,angle,per_plate,measures)
        args = (devices,quantity,hold,delays,ready,parallel,budget,minutes,milestone,spent)
        singles,splits = assignment_routes(*args)
        # Only pay for missing plate sizes if the standard search had no safe choice.
        if devices and 2<=quantity<=6 and not any(r["outcome"]=="fits" for r in singles+splits):
            for resource,angle,maximum,measures in devices.values():
                missing = [n for n in range(1,maximum+1) if (resource.id,n) not in attempted]
                measure_sizes(resource,angle,measures,missing)
            extra_singles,extra_splits = assignment_routes(*args,flexible=True)
            extra = extra_singles+extra_splits
            winner = min((r for r in extra if r["outcome"]=="fits"),
                         key=lambda r:(r["cost"],r["upper_minutes"],r["id"]),default=None)
            if winner:
                (singles if len(winner["tracks"])==1 else splits).append(winner)
            trace.append({"tool":"check_partitions","detail":
                          f"常规方案未满足条件，按已测盘型复查 {len(extra)} 种分盘顺序。"+
                          ("已补充符合预算和交期的方案。" if winner else "未找到同时符合预算和交期的方案。")})
    routes = singles+splits
    fits = [r for r in routes if r["outcome"]=="fits"]
    chosen = min(fits,key=lambda r:(r["cost"],r["upper_minutes"],r["id"]),default=None)
    winning_single = min((r for r in singles if r["outcome"]=="fits"),key=lambda r:r["cost"],default=None)
    fastest_single = min(singles,key=lambda r:r["upper_minutes"],default=None)
    tradeoffs = alternatives(routes,budget,minutes,milestone) if not chosen else []
    objectives = ("cost","upper_minutes","first_upper") if milestone else ("cost","upper_minutes")
    visible = {r["id"] for r in singles+frontier(routes,objectives)}
    visible.update(r["id"] for r in tradeoffs)
    if chosen:
        visible.add(chosen["id"])
    trace.append({"tool":"compare_delivery","detail":f"比较 {len(singles)} 条单机路线、{len(splits)} 种分单结果"})
    for route in routes:
        route["delay_margins"] = delay_margins(route, minutes, milestone)
    return {"mesh":{"size":size,"faces":len(faces),"unit":unit,"sha256":sha256(data).hexdigest(),
                    "opening":center_opening(faces,size),"geometry_sha256":geometry},
            "input":{"quantity":total,"budget":budget,"minutes":minutes,"delays":delays,
                     "unavailable":unavailable,"milestone":milestone,"requested_milestone":requested_milestone,
                     "parallel":parallel,"progress":recovery,"fit_minutes":hold,"support":support},
            "profile":"PLA / 0.24 mm / 0.4 mm · 测试配置 · "+("自动支撑" if support else "无支撑"),"source":source,
            "material_yuan_per_gram":MATERIAL_PRICE,"generated_at":datetime.now(SHANGHAI).isoformat(timespec="seconds"),
            "completed":quantity==0,"recommended":chosen["id"] if chosen else None,
            "routes":[r for r in routes if r["id"] in visible],
            "candidates":routes,"unavailable":failures,"tradeoffs":tradeoffs,"trace":trace,
            "evaluation":{"single_count":len(singles),"split_count":len(splits),"incomplete":incomplete,
                          "fresh_slices":measured_count,"reused_slices":reused_count,
                          "fastest_single":fastest_single["id"] if fastest_single else None,
                          "feasible_single":winning_single["id"] if winning_single else None}}
