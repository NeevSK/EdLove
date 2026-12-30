"""Rewrites one migration so it replays on plain Postgres 16 without vector, postgis or pg_cron.

Vector and geography columns become text and their special indexes become plain ones, so every
table and column still exists with its name; only those column types differ from production.
"""
import re
import sys

s = open(sys.argv[1], encoding="utf-8").read()
s = re.sub(r'(?i)create\s+extension\s+(if\s+not\s+exists\s+)?"?(vector|postgis|pg_cron|pg_net|pgsodium|pg_graphql|pg_stat_statements|supabase_vault|pgjwt|http|pg_jsonschema|hypopg|index_advisor|wrappers|pgmq)"?[^;]*;', "-- extension left out;", s)
s = re.sub(r"(?i)(extensions\.)?vector\s*\(\s*\d+\s*\)", "text", s)
s = re.sub(r"(?i)(extensions\.)?(geography|geometry)\s*\([^)]*\)", "text", s)
s = re.sub(r"(?i)\b(extensions\.)?(geography|geometry)\b(?!\s*\()(?=\s*(,|\)|not|null|default|;|\[))", "text", s)
s = re.sub(r"(?i)using\s+(hnsw|ivfflat)\s*\([^;]*?\)\s*(with\s*\([^)]*\))?", "using btree (id)", s)
s = re.sub(r"(?i)using\s+gist\s*\(\s*\w+\s*\)", "using btree (id)", s)
open(sys.argv[2], "w", encoding="utf-8").write(s)
