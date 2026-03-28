# Intelligence Application Audit

Last updated: 2026-03-28

This audit answers a simple question:

Does the factory only collect intelligence, or does it actually apply it?

## Status Legend

- `Collected`: The system gathers or generates this intelligence
- `Surfaced`: It appears in dashboard, files, or queue state
- `Prompted`: It is injected into agent prompts or task context
- `Prioritizes`: It changes scoring, ranking, or routing decisions
- `Applies`: It can directly lead to implementation, deployment, or autonomous action

## Matrix

| Intelligence Source | Collected | Surfaced | Prompted | Prioritizes | Applies | Notes |
|---|---|---|---|---|---|---|
| Market research pain points | Yes | Yes | Yes | Yes | Yes | Core pipeline input; directly drives product selection, spec, and build flow. |
| Research outcome feedback from prior products | Yes | Partial | Yes | Partial | Partial | Used in research prompt shaping via `researchContext`, but not fully exposed as a first-class dashboard lane. |
| Meta-research on OpenClaw, skills, tools, orchestration | Yes | Partial | N/A | Partial | Yes | Strongest improvement loop: report -> proposal queue -> approval -> implementation -> validation. |
| Self-improvement skill discovery | Yes | Yes | N/A | Partial | Yes | Proposed skills can be generated and implemented. Installed skills alter future agent behavior. |
| Marketing intelligence playbook | Yes | Partial | Yes | Partial | Partial | Weekly playbook/benchmarks/platform updates are injected into marketing/content prompts. |
| Trend briefs | Yes | File-level | Yes | Partial | Partial | `TREND-BRIEF.md` is injected into content iteration and review paths. Strong prompt usage, weaker autonomous decisioning. |
| Channel scoring | Yes | Yes | Indirect | Yes | Yes | One of the most mature loops; affects growth queue and iteration priority. |
| Winning messages / hooks / angles | Yes | Yes | Yes | Yes | Yes | Used by growth queue, distribution, and content-generation paths. |
| Competitor briefs | Yes | File-level | Weak | No | No | `COMPETITOR-BRIEF.md` exists, but not yet strongly wired into prompts or automated decision loops. |
| Community replies / flagged questions | Yes | Yes | Weak | No | No | Good signal collection via `COMMUNITY.json` and social routes, but not yet strongly fed into support/iteration/growth logic. |
| Usage analytics | Yes | Yes | Yes | Yes | Yes | Strongly applied in iteration, growth, lifecycle, and company panel. |
| Retention / churn analytics | Yes | Yes | Yes | Yes | Yes | Mature loop; affects lifecycle automation and prioritization. |
| Pricing intelligence | Yes | Yes | Yes | Yes | Yes | Mature loop; queue, approval, execution, history, impact, and prioritization all exist. |
| Cost / profitability intelligence | Yes | Yes | Partial | Yes | Partial | Now affects iteration and growth prioritization, but not yet every ops lane. |

## What Is Strongly Applied Today

These intelligence types are not just “stored”; they genuinely alter system behavior:

1. Market research
2. Meta-research / self-improvement proposals
3. Installed OpenClaw skills
4. Channel scoring and message intelligence
5. Usage / activation / repeat analytics
6. Lifecycle / churn analytics
7. Pricing intelligence
8. Cost / profitability intelligence

## What Is Only Partially Applied

These are real collection systems, but the application loop is weaker:

1. Marketing intelligence playbook
   - Applied mostly through prompt injection
   - Not yet clearly shown as a decision driver in company ranking

2. Trend briefs
   - Used in content/content-iteration prompts
   - Not yet a strong independent prioritization signal

3. Competitor briefs
   - Generated successfully
   - Not yet clearly injected into coder/content/growth prompts in a broad way
   - Not yet used as a structured prioritization input

4. Community reply monitor
   - Collects useful post-launch signal
   - Not yet strongly connected to:
     - support queue generation
     - product iteration priority
     - growth adjustments

## Strongest Existing “Research -> Action” Loop

The most complete intelligence application path in the system today is:

`meta-researcher -> report -> metaResearchProcessor -> proposal queue -> auto/manual approval -> proposalImplementer -> validator -> deployed behavior`

That is a true learning-and-application loop, not just research storage.

## Biggest Remaining Gaps

### 1. Competitor intelligence should affect growth and positioning

Recommended next step:

- Inject `COMPETITOR-BRIEF.md` into:
  - marketing-plan prompts
  - landing-page prompts
  - content prompts
  - growth draft generation
- Add a `competitive pressure` / `differentiation opportunity` signal to Growth Queue

### 2. Community replies should feed operations automatically

Recommended next step:

- Convert flagged community replies into:
  - support queue items
  - lifecycle queue items
  - iteration reasons
  - message-bank updates when users repeat the same wording

### 3. Marketing playbook should influence ranking, not only prompt text

Recommended next step:

- Turn platform updates / benchmarks into structured signals used by:
  - growth action selection
  - content mode selection
  - autopublish safety decisions

## Bottom Line

The factory is already applying intelligence in several mature loops.

The strongest applied intelligence categories are:

- research
- self-improvement / OpenClaw / skills
- usage + lifecycle analytics
- pricing
- cost / profitability

The weaker application areas are:

- competitor intelligence
- community reply intelligence
- marketing playbook intelligence

Those are the next best places to harden if the goal is a truly self-improving end-to-end product factory.
