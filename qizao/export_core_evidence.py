"""Prepare the public replay from recorded PrusaSlicer measurements."""

import json
from pathlib import Path

from .engine import demo_stl


def route_data(route):
    tracks = []
    for track in route["tracks"]:
        tracks.append({key:track[key] for key in (
            "id","name","quantity","queue","batches","measurements"
        )})
    return {**{key:route[key] for key in ("id","name","cost","first_upper","upper_minutes")},
            "tracks":tracks}


def main():
    root = Path(__file__).resolve().parent
    measurements = json.loads((root/"demo-evidence.json").read_text(encoding="utf-8"))
    split, recovery = (measurements[key] for key in ("parallel_milestone","production_recovery"))
    assert not split["evaluation"]["incomplete"] and not recovery["evaluation"]["incomplete"]
    archive = {
        "created":split["generated_at"],"mesh":split["mesh"],"profile":split["profile"],"conditions":split["input"],
        "normal":next(r["id"] for r in split["candidates"] if r["id"]=="parallel-3-3"),
        "routes":[route_data(r) for r in split["candidates"]],
        "recovery":{
            "conditions":recovery["input"],"route":route_data(next(
                r for r in recovery["routes"] if r["id"]==recovery["recommended"]
            )),
            "full_run":next(r["upper_minutes"] for r in measurements["baseline"]["routes"] if r["id"]=="small")
        }
    }
    dst = root/"quick-site"/"dist"
    (dst/"core-evidence.json").write_text(json.dumps(archive,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    (dst/"showcase-stand.stl").write_bytes(demo_stl())


if __name__=="__main__":
    main()
