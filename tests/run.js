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
    name: 'portfolio allocation downgrades otherwise strong assets when live verification fails',
    fn: require('./portfolioAllocation.test.js').runPortfolioVerificationFailureTest
  },
  {
    name: 'portfolio allocation treats weak live verification as rescue pressure',
    fn: require('./portfolioAllocation.test.js').runPortfolioVerificationWeakTest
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
