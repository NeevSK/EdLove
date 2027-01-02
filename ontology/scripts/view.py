"""A page to look at the ontology and the links graph: the chain from reality to the screen,
every class's lifecycle as a diagram, and impact (upstream and downstream) of any node.

Reads ontology/gurudevi.yaml and ontology/links/out/graph.json (run links.py build first).
Writes ontology/links/out/view/index.html and data.json. Deterministic: no clock.
Open index.html through a local server (it fetches data.json), or publish both files.

Usage (repo root):
  python -I ontology/scripts/view.py [--root DIR]
"""

import json
import sys
from pathlib import Path

import yaml

argv = sys.argv[1:]
root = Path(argv[argv.index("--root") + 1]) if "--root" in argv else Path.cwd()
onto = yaml.safe_load((root / "ontology/gurudevi.yaml").read_text())
graph = json.loads((root / "ontology/links/out/graph.json").read_text())
FORMS = {"Thing", "Context", "Holon", "Structure", "Course", "Coupling", "Position", "Recognition", "Norm"}


def lifecycle(c: dict) -> dict | None:
    lc = (c.get("annotations") or {}).get("lifecycle")
    if not lc:
        return None
    lc = lc.get("value", lc)
    create = lc.get("create") or []
    return {
        "start": lc.get("start"),
        "within": lc.get("within"),
        "create": create if isinstance(create, list) else [create],
        "transitions": lc.get("transitions") or [],
    }


def form(name: str, seen=()) -> str | None:
    c = onto["classes"][name]
    f = next((m for m in c.get("mixins") or [] if m in FORMS), None)
    if f or not c.get("is_a") or c["is_a"] in seen:
        return f
    return form(c["is_a"], (*seen, name))


classes, area = [], "Bonds and circles"
for name, c in onto["classes"].items():
    if c.get("mixin"):
        continue
    if name == "Classroom":
        area = "Learning"
    if name == "MoodLog":
        area = "Other running operations"
    classes.append({
        "name": name,
        "area": area,
        "form": form(name),
        "is_a": c.get("is_a"),
        "desc": " ".join((c.get("description") or "").split()),
        "lifecycle": lifecycle(c),
    })

out = root / "ontology/links/out/view"
out.mkdir(parents=True, exist_ok=True)
data = {"classes": classes, "nodes": {k: v.get("layer") for k, v in graph["nodes"].items()},
        "edges": graph["edges"], "gaps": graph["gaps"]}
(out / "data.json").write_text(json.dumps(data, separators=(",", ":"), sort_keys=True) + "\n")
page = (Path(__file__).parent / "view.html").read_text()
(out / "index.html").write_text(page)
print(f"view: {len(classes)} classes, {len(data['nodes'])} nodes -> {out.relative_to(root)}")
