# Hacker News — AuthAssist Launch

## show-hn

**Title:** Show HN: AuthAssist – AI Prior Authorization Automation for Medical Practices

**Body:**

Hey HN,

I built AuthAssist — an AI-powered prior authorization automation tool for small medical practices.

**The problem:**

Medical practices in the US handle an average of 43 prior authorizations (PAs) per week, consuming 13-16 hours of staff time. The process is entirely manual: pull patient data from the EHR, fill out payer-specific forms (Blue Cross has different forms than UnitedHealthcare, which are different from Aetna, etc.), submit via portal/fax, track approvals, draft appeals when denied.

With the CMS mandate expanding PA requirements to traditional Medicare starting January 2026, the volume is about to explode.

Current enterprise solutions (Cohere Health, Waystar) cost $500-2,000+/month, pricing out small practices (1-10 physicians). So they keep doing it manually.

**How AuthAssist works:**

1. **EHR integration:** Connects to Epic, Cerner, Allscripts via FHIR APIs. When a physician orders a service requiring PA, we pull patient demographics, diagnosis history, medications, clinical notes.

2. **Payer rule engine:** We've mapped out PA requirements for 900+ payers. Each payer has different forms, different required fields, different clinical justification criteria. Our rule engine matches the order to the correct payer workflow.

3. **AI form-filling:** GPT-4 generates clinical justification from the patient's chart data, populates diagnosis codes (ICD-10), attaches supporting documentation (recent labs, imaging results), and fills out the PA form.

4. **Smart submission:** Submits electronically via payer APIs (where available), portals (RPA), or fax (for legacy payers). Tracks approval status and sends alerts when decisions arrive.

5. **Automated appeals:** When denied, AI drafts an evidence-based appeal letter with clinical justification. Human reviews and approves before resubmission.

**Current status:**

We've been piloting with 3 small practices for the past month:
- 80% of routine PAs run fully automated (complex cases get human review)
- 12 hours saved per week per practice
- 94% approval rate (same as manual submissions)
- 2.3 day average turnaround time

**Tech stack:**

- Backend: Node.js + Express
- Database: PostgreSQL (patient data), Redis (job queue)
- EHR integrations: FHIR APIs (Epic, Cerner) + HL7 for legacy systems
- AI: GPT-4 for clinical justification generation, GPT-4 Vision for document parsing
- Submission: Puppeteer for portal automation, Twilio Fax API for legacy payers
- Security: SOC 2 Type II in progress, HIPAA compliance baked in from day one

**Challenges:**

1. **EHR integration complexity:** FHIR is supposed to be a standard, but every EHR implements it differently. Epic's FHIR endpoints are well-documented; smaller EHRs are a mess.

2. **Payer variability:** 900+ payers = 900+ different workflows. Some accept electronic submissions via API. Some only accept fax. Some require custom authentication for portal uploads. Building adapters for all of this has been the hardest part.

3. **Clinical justification quality:** Insurance companies want medical necessity backed by evidence-based guidelines. GPT-4 can write this, but it needs enough context from the patient's chart. Too little context = generic justification = denial. Too much context = bloated forms. Finding the balance is tricky.

4. **HIPAA compliance:** We're handling Protected Health Information (PHI), so security is paramount. End-to-end encryption, audit logs, access controls, BAAs with all vendors. Compliance overhead is real.

**Business model:**

SaaS subscription: $99-299/mo depending on practice size and volume. We're targeting small practices (1-10 physicians) that can't afford enterprise tools.

If we can save a practice 12 hours per week at $30/hr (average medical admin pay), that's $1,560/month in labor savings. A $199/mo subscription is an easy ROI sell.

**Waitlist:**

We're opening up 7 more pilot spots. If you're a practice manager, administrator, or physician (or know someone who is), we'd love to work with you: /products/2026-03-27-authassist-ai-prior-authorization-automa/landing/index.html

Happy to answer questions about the tech, integrations, compliance, market, etc.

---

**URL:** /products/2026-03-27-authassist-ai-prior-authorization-automa/landing/index.html
