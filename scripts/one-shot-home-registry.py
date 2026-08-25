from pathlib import Path

path = Path('docs/features/feature-registry.json')
text = path.read_text()
start_marker = '    {\n      "featureId": "piner-home-scene",'
next_marker = '\n    },\n    {\n      "featureId": "learner-journey",'
start = text.find(start_marker)
next_pos = text.find(next_marker, start)
if start < 0 or next_pos < 0:
    raise SystemExit('Unable to locate exact piner-home-scene registry block')
replacement = '''    {
      "featureId": "piner-home-scene",
      "title": "Piner Home Scene",
      "specPath": "docs/features/approved/piner-home-scene.md",
      "supplementalPaths": ["docs/features/intakes/piner-cluster-issue-12-2026-08-18.md"],
      "specStatus": "APPROVED",
      "implementationStatus": "NOT_STARTED",
      "governanceMode": "STANDARD_V1",
      "foundationReviewStatus": "COMPLETE",
      "foundationReviewEvidence": ["docs/features/approved/piner-home-scene.md", "docs/features/approved/recurring-learning-commercial-spine.md", "docs/features/approved/member-authentication.md", "docs/adr/0029-learner-delivery-greenfield-ontology.md", "docs/features/intakes/piner-cluster-issue-12-2026-08-18.md"],
      "readinessStatus": "READY_WITH_PREREQUISITES",
      "handoffPath": "docs/features/approved/piner-home-scene-f0-read-runtime-handoff-v1.md",
      "handoffStatus": "BLOCKED_BY_PREREQUISITES",
      "dependencies": [
        {"featureId": "member-authentication", "requiredRuntimeState": "DOMAIN_CONTRACT_AVAILABLE"},
        {"featureId": "recurring-learning-commercial-spine", "requiredRuntimeState": "LOCAL_INTEGRATED"},
        {"featureId": "learner-journey", "requiredRuntimeState": "DOMAIN_CONTRACT_AVAILABLE"},
        {"featureId": "delivery-occurrence-capacity", "requiredRuntimeState": "LOCAL_INTEGRATED"},
        {"featureId": "participation-attendance-visit-diary", "requiredRuntimeState": "LOCAL_INTEGRATED"},
        {"featureId": "open-studio-plg", "requiredRuntimeState": "LOCAL_INTEGRATED"},
        {"featureId": "piner-member-experience", "requiredRuntimeState": "DOMAIN_CONTRACT_AVAILABLE"}
      ],
      "surfaces": ["piner", "pino-core", "pino-team-os"]
    }'''
text = text[:start] + replacement + text[next_pos + len('\n    }'):]
path.write_text(text)
