#!/usr/bin/env python3
"""
scripts/audit-knowledge-standards.py

Empirically parses the real downloaded Knowledge Organization artifacts in
data/knowledge-standards/ using rdflib and Python JSON tooling.
Outputs grounded counts, class/concept hierarchies, and cross-system structural
discrepancies into reports/knowledge-standards-audit.json and stdout.
"""
import csv
import json
import re
from pathlib import Path
from collections import Counter
from rdflib import Graph, Namespace, RDF, RDFS, OWL
from rdflib.namespace import SKOS

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data" / "knowledge-standards"
REPORT_PATH = ROOT / "reports" / "knowledge-standards-audit.json"
REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)


def label_of(g: Graph, uri) -> str:
    for p in (SKOS.prefLabel, RDFS.label):
        vals = list(g.objects(uri, p))
        for v in vals:
            if getattr(v, "language", None) in (None, "en"):
                return str(v)
        if vals:
            return str(vals[0])
    s = str(uri)
    return s.rsplit("#", 1)[-1].rsplit("/", 1)[-1]


def inspect_bfo():
    g = Graph()
    g.parse(DATA_DIR / "bfo-2020" / "bfo-core.ttl", format="turtle")
    classes = sorted(set(g.subjects(RDF.type, OWL.Class)), key=str)
    obj_props = sorted(set(g.subjects(RDF.type, OWL.ObjectProperty)), key=str)
    top_classes = [c for c in classes if not any(isinstance(o, type(c)) and o != OWL.Thing for o in g.objects(c, RDFS.subClassOf))]
    return {
        "triples": len(g),
        "classes": len(classes),
        "objectProperties": len(obj_props),
        "classLabels": [{"uri": str(c), "label": label_of(g, c)} for c in classes],
        "topClassLabels": [label_of(g, c) for c in top_classes if str(c).startswith("http")],
    }


def inspect_dolce(filename: str):
    g = Graph()
    g.parse(DATA_DIR / "dolce" / filename, format="xml")
    classes = sorted({c for c in g.subjects(RDF.type, OWL.Class) if str(c).startswith("http")}, key=str)
    obj_props = sorted({p for p in g.subjects(RDF.type, OWL.ObjectProperty) if str(p).startswith("http")}, key=str)
    top_classes = [
        c for c in classes
        if not any(str(o).startswith("http") and o != OWL.Thing and o != c for o in g.objects(c, RDFS.subClassOf))
    ]
    return {
        "file": filename,
        "triples": len(g),
        "classes": len(classes),
        "objectProperties": len(obj_props),
        "topClasses": [{"uri": str(c), "label": label_of(g, c)} for c in top_classes[:25]],
        "sampleClasses": [{"uri": str(c), "label": label_of(g, c)} for c in classes[:35]],
    }


def inspect_ilc2():
    g = Graph()
    g.parse(DATA_DIR / "ilc2" / "ILC2.ttl", format="turtle")
    concepts = set(g.subjects(RDF.type, SKOS.Concept))
    broader_edges = list(g.triples((None, SKOS.broader, None)))
    schemes = list(g.subjects(RDF.type, SKOS.ConceptScheme))
    top_concepts = list(g.objects(None, SKOS.hasTopConcept)) or [
        c for c in concepts if not list(g.objects(c, SKOS.broader))
    ]
    # Collect level-1 / notation classes (1-letter lowercase a..z or top classes)
    notations = []
    for c in concepts:
        n = next((str(x) for x in g.objects(c, SKOS.notation)), None)
        if n and len(n) <= 2 and n.isalpha():
            notations.append({"notation": n, "uri": str(c), "label": label_of(g, c)})
    notations.sort(key=lambda x: x["notation"])
    return {
        "triples": len(g),
        "concepts": len(concepts),
        "broaderEdges": len(broader_edges),
        "schemes": [str(s) for s in schemes],
        "topConceptCount": len(set(top_concepts)),
        "primaryNotations": notations[:45],
    }


def inspect_msc2020():
    schema_g = Graph()
    schema_g.parse(DATA_DIR / "msc2020" / "mscvocab-2020.ttl", format="turtle")
    cg = Graph()
    cg.parse(DATA_DIR / "msc2020" / "msc-2020-suggestion4.ttl", format="turtle")
    concepts = set(cg.subjects(RDF.type, SKOS.Concept))
    broader_edges = list(cg.triples((None, SKOS.broader, None)))
    top_two_digit = []
    depth_buckets = Counter()
    for c in concepts:
        n = next((str(x) for x in cg.objects(c, SKOS.notation)), "")
        if n.endswith("-XX") or len(n) == 2:
            top_two_digit.append({"notation": n, "uri": str(c), "label": label_of(cg, c)})
            depth_buckets["top_2digit"] += 1
        elif len(n) == 3:
            depth_buckets["mid_3digit"] += 1
        elif len(n) == 5:
            depth_buckets["leaf_5digit"] += 1
        else:
            depth_buckets["other"] += 1
    top_two_digit.sort(key=lambda x: x["notation"])
    return {
        "schemaTriples": len(schema_g),
        "conceptTriples": len(cg),
        "concepts": len(concepts),
        "broaderEdges": len(broader_edges),
        "depthCounts": dict(depth_buckets),
        "sampleTopTwoDigit": top_two_digit[:18],
    }


def inspect_openalex():
    domains = json.loads((DATA_DIR / "openalex" / "domains.json").read_text(encoding="utf-8"))
    fields = json.loads((DATA_DIR / "openalex" / "fields.json").read_text(encoding="utf-8"))
    subfields = json.loads((DATA_DIR / "openalex" / "subfields.json").read_text(encoding="utf-8"))
    topics = json.loads((DATA_DIR / "openalex" / "topics.json").read_text(encoding="utf-8"))

    with_wiki = sum(1 for t in topics if (t.get("ids") or {}).get("wikipedia"))
    with_wikidata = sum(1 for d in domains + fields + subfields + topics if (d.get("ids") or {}).get("wikidata"))
    psych_topics = [
        {"id": t["id"], "name": t["display_name"], "subfield": (t.get("subfield") or {}).get("display_name"), "field": (t.get("field") or {}).get("display_name")}
        for t in topics
        if any(k in t["display_name"].lower() for k in ("psychoanaly", "cognitive behavioral", "psychometr", "mindfulness"))
    ][:20]
    math_subfields = [
        {"id": s["id"], "name": s["display_name"], "topics": len(s.get("topics") or [])}
        for s in subfields
        if (s.get("field") or {}).get("display_name") == "Mathematics"
    ]
    return {
        "domains": [{"id": d["id"], "name": d["display_name"], "wikidata": (d.get("ids") or {}).get("wikidata")} for d in domains],
        "fieldsCount": len(fields),
        "subfieldsCount": len(subfields),
        "topicsCount": len(topics),
        "topicsWithWikipediaUrl": with_wiki,
        "entitiesWithWikidataId": with_wikidata,
        "mathSubfields": math_subfields,
        "samplePsychologyTopics": psych_topics,
    }


def inspect_isced():
    data = json.loads((DATA_DIR / "isced-f" / "isced-f-2013.json").read_text(encoding="utf-8"))
    bindings = data.get("results", {}).get("bindings", [])
    roots = [
        {"uri": b["concept"]["value"], "notation": b.get("notation", {}).get("value"), "label": b.get("label", {}).get("value")}
        for b in bindings
        if not b.get("broader")
    ]
    return {
        "bindings": len(bindings),
        "roots": roots,
    }


def inspect_physh():
    g = Graph()
    g.parse(DATA_DIR / "physh" / "physh_skos_compat.ttl", format="turtle")
    concepts = set(g.subjects(RDF.type, SKOS.Concept))
    broader_edges = list(g.triples((None, SKOS.broader, None)))
    string_hits = []
    top_schemes = []
    for c in concepts:
        lbl = label_of(g, c)
        if "string theory" in lbl.lower() or "superstring" in lbl.lower():
            string_hits.append({"uri": str(c), "label": lbl})
        if not list(g.objects(c, SKOS.broader)):
            top_schemes.append({"uri": str(c), "label": lbl})
    return {
        "triples": len(g),
        "concepts": len(concepts),
        "broaderEdges": len(broader_edges),
        "topConcepts": top_schemes[:25],
        "stringTheoryHits": string_hits[:10],
    }


def inspect_glottolog():
    p = DATA_DIR / "glottolog" / "languages.csv"
    with p.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        total = 0
        levels = Counter()
        targets = []
        for row in reader:
            total += 1
            levels[row.get("Level", "unknown")] += 1
            name = row.get("Name", "")
            if name in ("Sinhala", "Tamil", "Pali", "Sanskrit", "Standard English") or row.get("ID") in ("sinh1246", "tami1289", "pali1273", "sans1269"):
                targets.append({
                    "id": row.get("ID"),
                    "name": name,
                    "level": row.get("Level"),
                    "iso": row.get("ISO639P3code"),
                    "family": row.get("Family_ID"),
                })
    return {"totalLanguoids": total, "levels": dict(levels), "keyLanguoids": targets}


def inspect_sumo():
    subclasses = []
    for fname in ("Merge.kif", "Mid-level-ontology.kif"):
        txt = (DATA_DIR / "sumo" / fname).read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"^\(subclass\s+([A-Za-z0-9_-]+)\s+([A-Za-z0-9_-]+)\)", txt, re.M):
            subclasses.append((m.group(1), m.group(2), fname))
    return {
        "subclassAxioms": len(subclasses),
        "sampleAxioms": [{"child": a, "parent": b, "file": fn} for a, b, fn in subclasses[:20]],
    }


def inspect_json_slice(rel_path: str):
    p = DATA_DIR / rel_path
    if not p.exists():
        return {"present": False, "count": 0}
    data = json.loads(p.read_text(encoding="utf-8"))
    return {"present": True, "count": len(data), "sample": data[:5]}


def inspect_vault_sqlite():
    import sqlite3
    db_path = DATA_DIR / "knowledge-index.sqlite"
    if not db_path.exists():
        return {"present": False, "concepts": 0, "relations": 0, "sources": []}
    conn = sqlite3.connect(str(db_path))
    cur = conn.cursor()
    sources = [
        {"sourceId": r[0], "name": r[1], "strata": r[2], "concepts": r[3], "relations": r[4]}
        for r in cur.execute("SELECT source_id, name, strata, concept_count, relation_count FROM sources ORDER BY concept_count DESC").fetchall()
    ]
    total_c = cur.execute("SELECT COUNT(*) FROM concepts").fetchone()[0]
    total_r = cur.execute("SELECT COUNT(*) FROM relations").fetchone()[0]
    conn.close()
    return {
        "present": True,
        "bytes": db_path.stat().st_size,
        "concepts": total_c,
        "relations": total_r,
        "sources": sources,
    }


def inspect_file_inventory(rel_path: str):
    p = DATA_DIR / rel_path
    if not p.exists():
        return {"present": False, "bytes": 0}
    return {"present": True, "bytes": p.stat().st_size}


def main():
    report = {
        "bfo2020": inspect_bfo(),
        "dolceBasic": inspect_dolce("DOLCEbasic.owl"),
        "dolceEpistemic": inspect_dolce("DOLCEepistemic.owl"),
        "ilc2": inspect_ilc2(),
        "msc2020": inspect_msc2020(),
        "openalex": inspect_openalex(),
        "iscedF": inspect_isced(),
        "physh": inspect_physh(),
        "glottolog": inspect_glottolog(),
        "sumo": inspect_sumo(),
        "mesh": inspect_json_slice("mesh/mesh-health-psych-slice.json"),
        "wikidata": inspect_json_slice("wikidata/benchmark-concepts.json"),
        "lcsh": inspect_json_slice("lcsh/subjects-slice.json"),
        "bulkArchives": {
            "acmCcs": inspect_file_inventory("acm-ccs/acm_ccs2012.xml"),
            "chebiLite": inspect_file_inventory("chebi/chebi_lite.obo.gz"),
            "goBasic": inspect_file_inventory("go/go-basic.obo"),
            "envoBasic": inspect_file_inventory("envo/envo-basic.obo"),
            "sweetZip": inspect_file_inventory("sweet/sweet-master.zip"),
            "meshFullNt": inspect_file_inventory("mesh/mesh.nt.gz"),
            "lcshFullNtGz": inspect_file_inventory("lcsh/subjects.skosrdf.nt.gz"),
            "zbwJelZip": inspect_file_inventory("jel/jel.ttl.zip"),
            "zbwStwZip": inspect_file_inventory("stw/stw.ttl.zip"),
            "englishWordNetZip": inspect_file_inventory("wordnet/english-wordnet-2026-json.zip"),
        },
        "vaultSqlite": inspect_vault_sqlite(),
    }
    REPORT_PATH.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print("=== EMPIRICAL KNOWLEDGE STANDARDS AUDIT ===")
    print(f"BFO 2020:        triples={report['bfo2020']['triples']}, classes={report['bfo2020']['classes']}, objProps={report['bfo2020']['objectProperties']}")
    print(f"DOLCEbasic:      triples={report['dolceBasic']['triples']}, classes={report['dolceBasic']['classes']}, objProps={report['dolceBasic']['objectProperties']}")
    print(f"DOLCEepistemic:  triples={report['dolceEpistemic']['triples']}, classes={report['dolceEpistemic']['classes']}, objProps={report['dolceEpistemic']['objectProperties']}")
    print(f"ILC2 SKOS:       triples={report['ilc2']['triples']}, concepts={report['ilc2']['concepts']}, broaderEdges={report['ilc2']['broaderEdges']}, level1Notations={len(report['ilc2']['primaryNotations'])}")
    print(f"MSC2020 SKOS:    schemaTriples={report['msc2020']['schemaTriples']}, conceptTriples={report['msc2020']['conceptTriples']}, concepts={report['msc2020']['concepts']}, depths={report['msc2020']['depthCounts']}")
    print(f"OpenAlex:        domains={len(report['openalex']['domains'])}, fields={report['openalex']['fieldsCount']}, subfields={report['openalex']['subfieldsCount']}, topics={report['openalex']['topicsCount']}, wikipediaLinks={report['openalex']['topicsWithWikipediaUrl']}, mathSubfields={len(report['openalex']['mathSubfields'])}")
    print(f"UNESCO ISCED-F:  bindings={report['iscedF']['bindings']}, roots={len(report['iscedF']['roots'])}")
    print(f"APS PhySH SKOS:  triples={report['physh']['triples']}, concepts={report['physh']['concepts']}, stringTheoryHits={len(report['physh']['stringTheoryHits'])}")
    print(f"Glottolog CLDF:  languoids={report['glottolog']['totalLanguoids']}, keyMatches={len(report['glottolog']['keyLanguoids'])}")
    print(f"IEEE SUMO KIF:   subclassAxioms={report['sumo']['subclassAxioms']}")
    print(f"Slices (JSON):   MeSH={report['mesh']['count']}, Wikidata={report['wikidata']['count']}, LCSH={report['lcsh']['count']}")
    v = report["vaultSqlite"]
    print(f"Vault SQLite:    present={v['present']}, concepts={v['concepts']}, relations={v['relations']}, sources={len(v['sources'])}")
    print(f"Wrote full JSON report to {REPORT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
