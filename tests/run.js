const tests = [
  {
    name: 'factory events append and order correctly',
    fn: require('./factoryEvents.test.js').runFactoryEventsTest
  },
  {
    name: 'growth decision chooses scale for strong healthy traction',
    fn: require('./growthDecisionEngine.test.js').runGrowthDecisionScaleTest
  },
  {
    name: 'growth decision chooses funnel fix for weak activation',
    fn: require('./growthDecisionEngine.test.js').runGrowthDecisionFunnelTest
  },
  {
    name: 'customer ops resolves pilot follow-up recipients from waitlist',
    fn: require('./customerOpsRecipients.test.js').runPilotFollowupRecipientTest
  },
  {
    name: 'customer ops resolves support recipients and dedupes emails',
    fn: require('./customerOpsRecipients.test.js').runSupportFollowupRecipientTest
  },
  {
    name: 'customer ops resolves churn rescue recipients from billing and app buckets',
    fn: require('./customerOpsRecipients.test.js').runChurnRescueRecipientTest
  },
  {
    name: 'customer ops processor completes queued task and writes artifacts',
    fn: require('./queueProcessors.test.js').runCustomerOpsProcessorTest
  },
  {
    name: 'growth queue processor completes queued task in brief-only mode',
    fn: require('./queueProcessors.test.js').runGrowthQueueProcessorTest
  },
  {
    name: 'spec acceptance contract parses and writes normalized artifacts',
    fn: require('./specAcceptance.test.js').runSpecAcceptanceTest
  },
  {
    name: 'build contract parses and writes archetype artifacts',
    fn: require('./buildContract.test.js').runBuildContractTest
  },
  {
    name: 'factory handoff packet writes a discovery-to-execution artifact',
    fn: require('./factoryHandoff.test.js').runFactoryHandoffArtifactTest
  },
  {
    name: 'factory compliance enforces build contract archetype requirements',
    fn: require('./factoryCompliance.test.js').runFactoryComplianceBuildContractTest
  },
  {
    name: 'spec UX and auth-billing contract coverage heuristics stay enforceable',
    fn: require('./specContractCoverage.test.js').runSpecContractCoverageTest
  },
  {
    name: 'agent state keeps concurrent runs per type without losing live summary',
    fn: require('./agentState.test.js').runAgentStateConcurrencyTest
  },
  {
    name: 'agent run recovery recommends retry for first blocked build issue',
    fn: require('./agentRunRecovery.test.js').runAgentRunRecoveryRetryTest
  },
  {
    name: 'agent run recovery switches to inspection after repeated blocked debug retries',
    fn: require('./agentRunRecovery.test.js').runAgentRunRecoveryInspectTest
  },
  {
    name: 'post-launch priority escalates to architecture redesign for structural product pressure',
    fn: require('./architectureRedesign.test.js').runArchitectureRedesignPriorityTest
  },
  {
    name: 'redesign task prompt writes a concrete redesign artifact contract',
    fn: require('./redesignArtifactFlow.test.js').runRedesignPromptShapeTest
  },
  {
    name: 'company redesign loader reads redesign plan artifacts for dashboard use',
    fn: require('./redesignArtifactFlow.test.js').runRedesignPlanLoaderTest
  },
  {
    name: 'company build contract loader reads build contract artifacts for dashboard use',
    fn: require('./buildContractSummary.test.js').runBuildContractSummaryLoaderTest
  },
  {
    name: 'company product summary signals expose stage requirements verification and automation state',
    fn: require('./companyProductSummary.test.js').runCompanyProductSummarySignalTest
  },
  {
    name: 'company product summary builds compact execution outcome badges for growth pricing and customer ops lanes',
    fn: require('./companyProductSummary.test.js').runExecutionOutcomeSummaryTest
  },
  {
    name: 'company build contract drift summary groups contract failures for dashboard use',
    fn: require('./buildContractDrift.test.js').runBuildContractDriftSummaryTest
  },
  {
    name: 'deploy verification artifact writes a live verification contract from spec',
    fn: require('./deployVerificationFlow.test.js').runDeployVerificationArtifactTest
  },
  {
    name: 'company deploy verification loader reads live verification artifacts for dashboard use',
    fn: require('./deployVerificationFlow.test.js').runDeployVerificationLoaderTest
  },
  {
    name: 'deploy verification result artifact records completed live checks for dashboard use',
    fn: require('./deployVerificationFlow.test.js').runDeployVerificationResultFlowTest
  },
  {
    name: 'deploy verification run artifact records attempted automated checks for dashboard use',
    fn: require('./deployVerificationFlow.test.js').runDeployVerificationRunFlowTest
  },
  {
    name: 'deploy verification probe confirms HTML evidence from a live URL response',
    fn: require('./deployVerificationFlow.test.js').runDeployVerificationProbeTest
  },
  {
    name: 'deploy verification route discovery finds auth and billing candidates from product HTML',
    fn: require('./deployVerificationFlow.test.js').runAuthBillingRouteDiscoveryTest
  },
  {
    name: 'deploy verification history builds an adaptive strategy note from recent outcomes',
    fn: require('./deployVerificationFlow.test.js').runDeployVerificationHistoryTest
  },
  {
    name: 'deploy verification snapshot scores weak and failed live evidence consistently',
    fn: require('./deployVerificationFlow.test.js').runDeployVerificationSnapshotTest
  },
  {
    name: 'deploy recovery outcome waits for follow-up verification before judging improvement',
    fn: require('./deployVerificationFlow.test.js').runDeployRecoveryOutcomeTest
  },
  {
    name: 'deploy verification strategy escalates from rerun to inspection after repeated weak runs',
    fn: require('./deployVerificationFlow.test.js').runDeployVerificationStrategyEscalationTest
  },
  {
    name: 'deploy diagnostics loader bundles deploy report, meta, and compliance blockers',
    fn: require('./deployVerificationFlow.test.js').runDeployDiagnosticsLoaderTest
  },
  {
    name: 'deploy diagnostics loader pulls recent build/debug agent log snippets',
    fn: require('./deployVerificationFlow.test.js').runDeployAgentLogsLoaderTest
  },
  {
    name: 'deploy recovery plan chooses a corrective workflow for paid and non-paid assets',
    fn: require('./deployVerificationFlow.test.js').runDeployRecoveryPlanTest
  },
  {
    name: 'failed deploy verification pushes post-launch priority toward shipped-product fixes',
    fn: require('./deployVerificationPriority.test.js').runDeployVerificationPriorityTest
  },
  {
    name: 'contract drift pushes post-launch priority toward contract repair',
    fn: require('./contractDriftPriority.test.js').runContractDriftPriorityTest
  },
  {
    name: 'portfolio allocation downgrades otherwise strong assets when live verification fails',
    fn: require('./portfolioAllocation.test.js').runPortfolioVerificationFailureTest
  },
  {
    name: 'portfolio allocation treats weak live verification as rescue pressure',
    fn: require('./portfolioAllocation.test.js').runPortfolioVerificationWeakTest
  },
  {
    name: 'social direct posting keeps twitter drafts in a post-ready thread shape',
    fn: require('./socialDirectPosting.test.js').runSocialDirectPostingDraftShapeTest
  },
  {
    name: 'landing SEO defaults rewrite localhost OG and canonical URLs to the deploy domain',
    fn: require('./landingSeoUrls.test.js').runLandingSeoUrlsTest
  },
  {
    name: 'landing SEO defaults remove public URL tags entirely when no public URL exists yet',
    fn: require('./landingSeoUrls.test.js').runLandingSeoNoPublicUrlTest
  },
  {
    name: 'validation maturity starts in bootstrap mode with easier promotion thresholds',
    fn: require('./validationMaturity.test.js').runValidationMaturityBootstrapTest
  },
  {
    name: 'validation maturity tightens to scale mode after enough built and paid products',
    fn: require('./validationMaturity.test.js').runValidationMaturityScaleTest
  },
  {
    name: 'bootstrap validation can promote small-signal products to gather early learning',
    fn: require('./validationMaturity.test.js').runValidationPromotionBootstrapTest
  },
  {
    name: 'pipeline state initializes lifecycle tracking for acquisition monetization retention and weekly optimization',
    fn: require('./pipelineIntegrity.test.js').runPipelineLifecycleDefaultsTest
  },
  {
    name: 'pipeline lifecycle sync reflects acquisition monetization retention and weekly optimization state',
    fn: require('./pipelineIntegrity.test.js').runPipelineLifecycleSyncTest
  },
  {
    name: 'stage requirement summary highlights remaining blockers across build deploy monetization retention and optimization',
    fn: require('./pipelineIntegrity.test.js').runStageRequirementSummaryTest
  },
  {
    name: 'verification summary reflects deploy verification failures and billing readiness',
    fn: require('./pipelineIntegrity.test.js').runVerificationSummaryTest
  },
  {
    name: 'factory autoclose builds queueable actions for acquisition monetization retention and optimization gaps',
    fn: require('./factoryAutoclose.test.js').runBuildAutocloseActionsTest
  },
  {
    name: 'factory autoclose escalates failed deploy verification back into optimization recovery',
    fn: require('./factoryAutoclose.test.js').runDeployVerificationAutocloseTest
  },
  {
    name: 'factory autoclose queues growth pricing customer ops and optimization recovery work',
    fn: require('./factoryAutoclose.test.js').runApplyAutocloseActionsQueuesTest
  },
  {
    name: 'queue intelligence dedupes open recovery work and escalates repeated playbooks',
    fn: require('./queueIntelligence.test.js').runQueueDedupeTest
  },
  {
    name: 'factory autoclose respects dedupe and escalates repeated pricing and customer ops recovery',
    fn: require('./factoryAutoclose.test.js').runAutocloseDedupeAndEscalationTest
  },
  {
    name: 'queue intelligence switches strategies after repeated growth pricing and customer ops attempts',
    fn: require('./queueIntelligence.test.js').runQueueEscalationTest
  },
  {
    name: 'execution feedback writes completed growth pricing and customer ops work back into product lifecycle state',
    fn: require('./executionFeedback.test.js').runExecutionFeedbackLifecycleWritebackTest
  },
  {
    name: 'execution outcomes detect stalled growth pricing and customer ops lanes from lifecycle metrics',
    fn: require('./executionOutcomes.test.js').runExecutionOutcomesStallTest
  },
  {
    name: 'factory autoclose switches strategy when the last lane execution stalled on its target KPI',
    fn: require('./executionOutcomes.test.js').runAutocloseUsesStalledOutcomesTest
  },
  {
    name: 'pipeline timeout recovery applies across older in-flight products instead of only today',
    fn: require('./pipelineTimeouts.test.js').runPipelineTimeoutsAcrossDatesTest
  }
];

async function main() {
  let failed = 0;

  for (const test of tests) {
    try {
      await test.fn();
      console.log(`PASS ${test.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${test.name}`);
      console.error(error && error.stack ? error.stack : error);
    }
  }

  if (failed > 0) {
    process.exit(1);
  }

  console.log(`PASS ${tests.length} tests`);
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
