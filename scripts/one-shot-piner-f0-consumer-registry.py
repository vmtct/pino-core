from pathlib import Path

path = Path('docs/features/feature-registry.json')
text = path.read_text()

def replace_block(feature_id: str, next_feature_id: str, replacement: str):
    global text
    start_marker = f'    {{\n      "featureId": "{feature_id}",'
    next_marker = f'\n    }},\n    {{\n      "featureId": "{next_feature_id}",'
    start = text.find(start_marker)
    next_pos = text.find(next_marker, start)
    if start < 0 or next_pos < 0:
        raise SystemExit(f'Unable to locate exact registry block for {feature_id}')
    text = text[:start] + replacement + text[next_pos + len('\n    }'):]

replace_block('piner-member-experience', 'member-authentication', '''    {
      "featureId": "piner-member-experience",
      "title": "Piner Member Experience",
      "specPath": "docs/features/approved/piner-member-experience.md",
      "supplementalPaths": ["docs/features/intakes/piner-cluster-issue-12-2026-08-18.md", "docs/features/approved/piner-cluster-technical-readiness-plan-v1.md"],
      "specStatus": "APPROVED",
      "implementationStatus": "NOT_STARTED",
      "governanceMode": "STANDARD_V1",
      "foundationReviewStatus": "COMPLETE",
      "foundationReviewEvidence": ["docs/features/approved/piner-member-experience.md", "docs/features/approved/member-authentication.md", "docs/adr/0029-learner-delivery-greenfield-ontology.md", "docs/features/intakes/piner-cluster-issue-12-2026-08-18.md"],
      "readinessStatus": "READY_WITH_PREREQUISITES",
      "handoffPath": "docs/features/approved/piner-member-experience-f0-consumer-runtime-handoff-v1.md",
      "handoffStatus": "BLOCKED_BY_PREREQUISITES",
      "dependencies": [
        {"featureId": "member-authentication", "requiredRuntimeState": "DOMAIN_CONTRACT_AVAILABLE"},
        {"featureId": "recurring-learning-commercial-spine", "requiredRuntimeState": "LOCAL_INTEGRATED"},
        {"featureId": "learner-journey", "requiredRuntimeState": "DOMAIN_CONTRACT_AVAILABLE"},
        {"featureId": "piner-home-scene", "requiredRuntimeState": "DOMAIN_CONTRACT_AVAILABLE"},
        {"featureId": "open-studio-plg", "requiredRuntimeState": "LOCAL_INTEGRATED"},
        {"featureId": "member-content-access", "requiredRuntimeState": "LOCAL_INTEGRATED"}
      ],
      "surfaces": ["piner", "pino-core", "pino-team-os", "pino-web"]
    }''')

replace_block('piner-home-scene', 'learner-journey', '''    {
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
        {"featureId": "open-studio-plg", "requiredRuntimeState": "LOCAL_INTEGRATED"}
      ],
      "surfaces": ["piner", "pino-core", "pino-team-os"]
    }''')

path.write_text(text)
