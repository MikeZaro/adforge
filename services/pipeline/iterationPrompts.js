function buildReviewTask({
  today,
  slug,
  productName,
  iterationNumber,
  phase,
  changelogContent,
  feedbackContent,
  postLaunchContext,
  intelligenceBrief,
  fileList
}) {
  const phaseInstructions = phase === 'intensive'
    ? 'Fix all issues. Prioritize user feedback, then UX, then code quality.'
    : phase === 'active'
      ? 'Focus on data-driven improvements only: analytics insights, support ticket themes, trend alignment, conversion optimization. Skip code-quality polish.'
      : 'Only address: new support ticket themes, significant metric changes, or security issues. Do not make cosmetic changes.';

  return `You are the Product Review Agent. Analyze this deployed product and identify concrete improvements.

## PRODUCT: ${productName}
## ITERATION: ${iterationNumber} (phase: ${phase})

Read these files:
1. mvp/${today}-spec.md - What the product should do
2. builds/${today}-${slug}/TEST-RESULTS.json - Current test results (if exists)

## CHANGELOG (what's already been improved):
${changelogContent}

## USER FEEDBACK:
${feedbackContent}

${postLaunchContext}

${intelligenceBrief ? `## INTELLIGENCE BRIEF:\n${intelligenceBrief}\n` : ''}

## SOURCE FILES (read these):
${fileList}

DO NOT read image files or binary files. DO NOT run shell commands.

## EVALUATE:
- Does the UI look professional? (layout, spacing, typography, colors, dark theme)
- Is error handling robust? (bad input, empty states, loading states)
- Are there missing features from the spec that users need?
- Would a real user find this easy and intuitive?
- Are there UX issues? (confusing flow, missing labels, no feedback on actions)
- Is the code clean? (duplicated logic, unused code, inconsistent patterns)
- What do the analytics say? (high bounce? low scroll depth? form drop-off?)
- What do support tickets reveal? (common confusion, missing docs, broken flows)
- Are there niche trends the product should capitalize on? (new features, timely hooks)
- Do winning messages suggest copy or CTA changes in the product?
- Are there cross-product patterns that should be applied?
- Has conversion changed? What might explain it?

## PHASE: ${phase.toUpperCase()}
${phaseInstructions}

## OUTPUT:
Write to: builds/${today}-${slug}/REVIEW-REPORT.md

Tag each improvement by type:
## Improvements
1. [HIGH][BUG] {file}: {what to change} - {why this matters to users}
2. [MED][UX] {file}: {what to change} - {why}
3. [MED][FEATURE] {file}: {what to change} - {inspired by trend/feedback}
4. [LOW][CONVERSION] {file}: {what to change} - {analytics insight}
5. [LOW][COPY] {file}: {what to change} - {based on winning messages}

Types: [BUG] [UX] [FEATURE] [CONVERSION] [COPY] [PERF]

If the product is solid, user feedback is addressed, and no data-driven improvements exist:
## No Improvements Needed
Product meets quality standards. All signals reviewed.

Prioritize: bugs > user feedback > analytics-driven UX > trend-inspired features > copy optimization.
If post-launch blockers exist, prioritize fixes that reduce support load, resolve bugs, improve conversion.
Go.`;
}

function buildImproveTask({
  today,
  slug,
  productName,
  currentImprovement,
  reviewContent,
  postLaunchContext,
  fileList
}) {
  return `You are the Improvement Agent. Fix ALL of the following issues in ${productName}.

## YOUR TASKS (fix ALL of these):
${currentImprovement}

## FULL REVIEW REPORT:
${reviewContent}

${postLaunchContext}

## SOURCE FILES (read and edit these):
${fileList}

## RULES:
1. Fix EVERY issue listed above - not just one
2. Don't break existing functionality
3. Keep the same architecture and patterns
4. If adding UI changes, maintain the existing design language
5. DO NOT run shell commands. Only read and edit files.
6. DO NOT read image or binary files - skip any task about icons/images.
7. Skip improvements about Chrome extension files - this is a web app.
8. Prefer fixes that reduce support burden, fix production-visible bugs, or improve conversion on high-traction channels.
9. Use the recommended action in the business context as the tiebreaker when multiple fixes are valid.
10. If the business context provides an iteration theme, prioritize fixes that match that theme before unrelated feature work.

Go.`;
}

module.exports = {
  buildImproveTask,
  buildReviewTask
};
