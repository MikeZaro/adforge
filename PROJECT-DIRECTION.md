# Project Direction

Last updated: 2026-03-30

## Canonical Intent

AdForge is not just a personal assistant workspace anymore.

It is an autonomous product factory whose job is to:

1. Find real B2B pain points
2. Turn them into constrained product opportunities
3. Build and launch customer-ready products
4. Learn from usage, revenue, and operations
5. Allocate effort across a growing portfolio

## System Hierarchy

- **Michael** sets direction, approves major bets, and reviews outcomes.
- **Mamba** is the orchestration persona and control plane.
- **AdForge** is the factory platform Mamba operates.
- **Products** are the individual assets the factory researches, builds, launches, and improves.

This means "Mamba" is still valid, but only as the operator layer.
The primary product of this repository is the factory itself.

## What Is Now Legacy

These older ideas should be treated as historical context, not the primary framing:

- AdForge as a general personal assistant workspace
- Mamba as an end in itself
- docs that describe the repo mainly as a personal command center

Those ideas are not fully wrong, but they are now incomplete.
The more accurate framing is:

`Mamba operates AdForge, and AdForge operates a product portfolio.`

## What Stays Core

- agent orchestration
- self-improvement and learning loops
- dashboard/control plane visibility
- market research and intelligence gathering
- constrained product generation
- growth, monetization, lifecycle, and profitability loops

## Default Product Thesis

The current default thesis is not "build anything."

It is:

- favor repeatable B2B products over novelty
- prefer constrained archetypes over freeform generation
- optimize for reliable delivery, not just idea generation
- treat `internal_workflow_app` as the primary production-track archetype unless a stronger pattern emerges

## Cleanup Rule

When a file conflicts with this direction, use this order of truth:

1. `PROJECT-DIRECTION.md`
2. roadmap and system architecture docs
3. operational docs
4. historical notes and logs

## Decision Filter

Before adding new capability, ask:

1. Does this make the factory more reliable, more profitable, or more coherent?
2. Does this strengthen the operator layer, the factory layer, or a product layer?
3. Is this a reusable system improvement, or just residue from an older phase?
4. Should this live in active docs, or be archived as historical context?

## Immediate Cleanup Priorities

- align identity docs around the operator/factory split
- stop describing the repo primarily as a personal command center
- treat dashboard language as factory control-plane language
- retire or rewrite docs that no longer match the current architecture
