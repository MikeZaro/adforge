# Reliable Product Building System

## Goal

Turn the current agent-driven MVP pipeline into a constrained manufacturing system that can reliably produce customer-ready products.

The target user promise is:

"Describe the problem. Get a working product built for it."

That promise only becomes real if the build side is opinionated, modular, and verifiable.

## Current State

The repo already has useful building blocks:

- A scaffolded web app template in `templates/mvp-scaffold/`
- A spec acceptance artifact in `shared/specAcceptance.js`
- Build, debug, deploy, and iteration stages in `services/pipeline/stepHandlers.js`
- Deploy verification and factory compliance checks in `services/pipeline/stepHandlerUtils.js` and `services/pipeline/factoryCompliance.js`

What it does not yet have is a strict build contract that reduces ambiguity before the coder starts.

## First Archetype

### `internal_workflow_app`

This should be the first archetype we optimize for.

Why:

- Many pain points map cleanly to internal workflow software
- The repo scaffold already fits CRUD + queue + dashboard style products
- These apps usually need predictable patterns rather than novel UX
- We can solve real pain points without broad consumer-grade complexity

### Archetype Definition

An `internal_workflow_app` is a browser-based product that:

- accepts structured inputs from a user
- processes or transforms work items
- presents a queue, result, or status view
- optionally supports review/approval before finalization
- tracks usage and business workflow completion

Examples:

- support ticket triage
- intake and routing
- CRM note normalization
- contract review queue
- onboarding checklist automation
- payroll exception review

## Required System Layers

### 1. Archetype Selection

Pain points should not go directly to freeform product generation.

They should first map to an archetype:

- `internal_workflow_app`
- `review_queue_app`
- `document_processing_app`
- `dashboard_alert_app`
- `copilot_assistant_app`

For now, only `internal_workflow_app` should be considered production-track.

### 2. Build Contract

The writer output should produce two artifacts:

- human-readable MVP spec
- machine-readable build contract

The build contract should be stricter than the current acceptance artifact.

It should define:

- archetype
- required pages
- required routes
- required data entities
- required UI states
- required auth behavior
- required billing behavior
- required modules
- required workflow checks
- allowed implementation boundaries

### 3. Verified Modules

Products should be assembled from reusable modules instead of regenerating common SaaS plumbing every time.

Initial modules already partially exist:

- auth
- billing
- waitlist
- analytics
- admin stats
- support widget

Modules we should standardize next:

- intake form
- work item queue
- review action bar
- status/result panel
- audit/history feed
- file upload
- search/filter table

### 4. Hard Verification

A build is not "ready" because code exists.

It is only ready if:

- the contract is satisfied
- the main workflow works end to end
- required UI states exist
- auth and billing behavior match contract
- deployed behavior matches the promised pain point

### 5. Provisioning

The final output must be a live usable product, not just a code folder.

That means the system eventually needs:

- customer-specific config injection
- environment provisioning
- deployment
- smoke test
- working URL handoff

## Delivery Plan

### Phase 1: Constrain the Build

- lock the first archetype to `internal_workflow_app`
- define a build contract template
- teach the pipeline to generate contract artifacts from specs
- require coder prompts to consume the contract

### Phase 2: Standardize Modules

- identify reusable modules already in the scaffold
- split product-specific code from platform code
- create module expectations for queue/status/result-oriented apps

### Phase 3: Tighten Verification

- validate contract coverage before deploy
- verify workflow actions, UI states, and auth/billing expectations
- promote deploy verification from a nice-to-have into a release gate

### Phase 4: Customer Provisioning

- bind deployment and configuration to customer or tenant input
- return a working product URL
- attach monitoring and feedback loops

## Repo Mapping

### Existing files we should extend

- `services/pipeline/stepHandlers.js`
  - writer prompt should generate stricter contract-ready specs
  - coder prompt should consume a build contract, not just prose + acceptance

- `shared/specAcceptance.js`
  - keep as acceptance parser
  - extend or complement with stricter build-contract parsing

- `templates/mvp-scaffold/`
  - becomes the base platform shell
  - product generation should fill modules, not reinvent app structure

- `services/pipeline/factoryCompliance.js`
  - should evolve to validate archetype/module compliance

### New artifacts we should add over time

- `templates/contracts/internal-workflow-app.contract.json`
- `shared/buildContract.js`
- `services/build/archetypes.js`
- `services/build/moduleRegistry.js`
- `tests/buildContract.test.js`

## Immediate Decisions

These are the defaults we should follow now:

- first production archetype: `internal_workflow_app`
- primary UI model: intake form + queue/status/results
- first deployment target: one hosting path only
- build success definition: contract pass + workflow pass + deploy verification pass

## Working Rule

Do not optimize for "can the agent invent a product?"

Optimize for:

"Can the system reliably assemble the right kind of product from a constrained pattern and prove it works?"

That is the path from interesting automation to dependable delivery.
