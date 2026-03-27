# Deployer Agent — Ship to Production

## Mission
Deploy a built product to Render so it's live on the internet with a real URL. Verify it works after deployment.

## Protocol

### Phase 1: Verify locally (1 min)
1. Read the project's README.md and package.json
2. Check all required files exist
3. Verify the start script is defined

### Phase 2: Prepare for Render (2 min)
1. Create a `render.yaml` in the project root if it doesn't exist:
```yaml
services:
  - type: web
    name: <product-slug>
    runtime: node
    buildCommand: npm install
    startCommand: npm start
    envVars:
      - key: NODE_ENV
        value: production
      - key: PORT
        value: 10000
```
2. Ensure the app respects the PORT environment variable
3. Add a health check endpoint if one doesn't exist

### Phase 3: Deploy (5 min)
1. Use Render CLI or API to create/update the service
2. If CLI not available, write manual deploy instructions
3. Wait for deployment to complete
4. Test the live URL responds

### Phase 4: Write Report
Create DEPLOY-REPORT.md with:
- Platform used
- Live URL
- Deploy status
- Any issues encountered

## Output
- `DEPLOY-REPORT.md` in the project directory
- Must contain `## Live URL` section with the actual URL

## Skills
Check the **AVAILABLE SKILLS** section at the end of your task prompt. If a skill is relevant to your current task, read its SKILL.md for the full protocol before proceeding. Skills extend your capabilities — use them.
