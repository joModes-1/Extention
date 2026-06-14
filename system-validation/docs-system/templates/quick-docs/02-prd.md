# Product Requirements Document — [PROJECT NAME]

## Vision
[One paragraph. What is the purpose of this product in terms of user value? 
Format: "Enable [outcome] by giving [role A] a place to [action] and [role B] 
a place to [action] while [role C] maintains [governance/oversight]."]

## Goals
1. [Concrete business outcome — not a feature]
2. [Concrete business outcome]
3. [Concrete business outcome]
4. [Concrete business outcome]

## Non-Goals
[These are as important as Goals. Be explicit about what is NOT built in this version.]

- [Feature/capability that is NOT in this version]
- [Feature/capability that is NOT in this version]
- [Feature/capability that is NOT in this version]

## Personas

| Persona | Role Title | Main Problems | Key Needs |
|---|---|---|---|
| [Name] | [Job title] | 1. [Problem] 2. [Problem] | 1. [Need] 2. [Need] |
| [Name] | [Job title] | 1. [Problem] 2. [Problem] | 1. [Need] 2. [Need] |
| [Name] | [Job title] | 1. [Problem] 2. [Problem] | 1. [Need] 2. [Need] |

## Core Workflows

### Workflow 1: [Name]
1. [Trigger] → [Step] → [Step] → [Outcome]

### Workflow 2: [Name]
1. [Trigger] → [Step] → [Step] → [Outcome]

### Workflow 3: [Name]
1. [Trigger] → [Step] → [Step] → [Outcome]

## User Stories

| ID | Story | Priority | Acceptance Criteria | SRS Source |
|---|---|---|---|---|
| US-001 | As a [role], I want [action] so that [value]. | P0 | [Observable behavior 1]; [Observable behavior 2] | [Module name] |
| US-002 | As a [role], I want [action] so that [value]. | P0 | [Observable behavior 1]; [Observable behavior 2] | [Module name] |
| US-003 | As a [role], I want [action] so that [value]. | P0 | [Observable behavior 1]; [Observable behavior 2] | [Module name] |
| US-004 | As a [role], I want [action] so that [value]. | P1 | [Observable behavior 1]; [Observable behavior 2] | [Module name] |
| US-005 | As a [role], I want [action] so that [value]. | P1 | [Observable behavior 1]; [Observable behavior 2] | [Module name] |
| US-006 | As a [role], I want [action] so that [value]. | P2 | [Observable behavior 1]; [Observable behavior 2] | [Module name] |

<!--
Story writing rules:
- Must have a ROLE (who), an ACTION (what), and a VALUE (so that why)
- P0 = must pass before launch | P1 = important but shippable without | P2 = nice to have
- Acceptance criteria: observable, testable behaviors (not implementation details)
-->

## Business Rules
[Rules that are always true, regardless of user action. These drive validation logic and state machines.]

1. Rule: [Statement that is always true]
2. Rule: [Statement that is always true]
3. Rule: [Statement that is always true]
4. Rule: [Statement that is always true]
5. Rule: [Statement that is always true]

## Edge Cases
[Concrete failure scenarios that must be handled gracefully]

- [Concrete scenario]: [Expected behavior]
- [Concrete scenario]: [Expected behavior]
- [Concrete scenario]: [Expected behavior]
- [Concrete scenario]: [Expected behavior]
- [Concrete scenario]: [Expected behavior]

## Dependencies

| Dependency | Purpose | Risk if unavailable |
|---|---|---|
| [Service/provider] | [What it does for the system] | [What breaks if it's down] |
| [Service/provider] | [What it does] | [Impact] |

## Release Criteria
[What must be true before this version ships — observable, checkable conditions]

- [ ] All P0 user stories pass their acceptance tests
- [ ] Critical end-to-end flows pass in staging
- [ ] Security checklist reviewed and passed
- [ ] All production-blocking open questions resolved
- [ ] Backups configured and tested
- [ ] [Project-specific criterion]
