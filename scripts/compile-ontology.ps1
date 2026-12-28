# Compile LinkML ontologies (Reality + Deps + Software) into JSON Schema, OWL, and SHACL, and validate instances.
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$OntDir = Join-Path $Root "docs\architecture\ontology"
$GenDir = Join-Path $OntDir "generated"
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false

New-Item -ItemType Directory -Force -Path $GenDir | Out-Null

function Write-Utf8NoBom($Path, $Lines) {
  $text = ($Lines -join "`n") + "`n"
  [System.IO.File]::WriteAllText($Path, $text, $Utf8NoBom)
}

function Compile-Model($Name, $LinkmlPath, $RootClass, $InstancePath) {
  Write-Host "Compiling $Name..."
  $jsonSchema = uvx --from linkml gen-json-schema $LinkmlPath
  if ($LASTEXITCODE -ne 0) { throw "gen-json-schema failed for $Name" }
  Write-Utf8NoBom (Join-Path $GenDir "$Name.schema.json") $jsonSchema

  $owlTtl = uvx --from linkml gen-owl $LinkmlPath
  if ($LASTEXITCODE -ne 0) { throw "gen-owl failed for $Name" }
  Write-Utf8NoBom (Join-Path $GenDir "$Name.owl.ttl") $owlTtl

  $shaclTtl = uvx --from linkml gen-shacl $LinkmlPath
  if ($LASTEXITCODE -ne 0) { throw "gen-shacl failed for $Name" }
  Write-Utf8NoBom (Join-Path $GenDir "$Name.shacl.ttl") $shaclTtl

  Write-Host "Validating $InstancePath..."
  uvx --from linkml linkml-validate -s $LinkmlPath -C $RootClass $InstancePath
  if ($LASTEXITCODE -ne 0) { throw "linkml-validate failed for $Name" }
}

Compile-Model "edlove-reality" (Join-Path $OntDir "edlove-reality.linkml.yaml") "RealityModel" (Join-Path $OntDir "instances\reality-domain.yaml")
Compile-Model "knowledge-organization" (Join-Path $OntDir "knowledge-organization.linkml.yaml") "KnowledgeUniverse" (Join-Path $OntDir "instances\knowledge-org-spine.yaml")
Compile-Model "deps" (Join-Path $OntDir "deps.linkml.yaml") "DepsModel" (Join-Path $OntDir "instances\deps-map.yaml")
Compile-Model "gurudevi" (Join-Path $OntDir "gurudevi.linkml.yaml") "SystemModel" (Join-Path $OntDir "instances\monorepo-map.yaml")

Write-Host "Generating fast JSON ontology cache (deps-map.json)..."
$depsJson = yq -o=json (Join-Path $OntDir "instances\deps-map.yaml")
if ($LASTEXITCODE -ne 0) { throw "yq JSON export failed for deps-map.yaml" }
Write-Utf8NoBom (Join-Path $GenDir "deps-map.json") $depsJson

Write-Host "Running cross-ontology & anchor integrity check..."
node (Join-Path $Root "scripts\plane.mjs") reconcile --check-links
if ($LASTEXITCODE -ne 0) { throw "Cross-ontology / anchor link verification failed" }

Write-Host "All ontology compilations & validations succeeded."
