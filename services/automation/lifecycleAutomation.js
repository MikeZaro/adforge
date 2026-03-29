function buildCurrentLifecycleSnapshot(product = {}) {
  const usage = product.usage || {};
  const retention = product.retention || {};
  const lifecycle = product.lifecycle || {};
  const community = product.communitySnapshot || {};
  const communityFlags = community.byFlag || {};
  return {
    signedUp: usage.signedUp || 0,
    activated: usage.activated || 0,
    repeatUsers: usage.repeatUsers || 0,
    activePaid: lifecycle.active || 0,
    pastDue: lifecycle.pastDue || 0,
    canceled: lifecycle.canceled || 0,
    dormantUsers: retention.dormantUsers || 0,
    churnRiskUsers: retention.churnRiskUsers || 0,
    paidUsers: usage.paidUsers || 0,
    communityFlagged: community.flaggedReplies || 0,
    communityQuestions: communityFlags.question || 0,
    communityComplaints: communityFlags.complaint || 0,
    communityFeatureRequests: communityFlags.feature_request || 0
  };
}

function buildLifecycleActionKpis(action, product = {}) {
  const usage = product.usage || {};
  const retention = product.retention || {};
  const lifecycle = product.lifecycle || {};
  const support = product.supportRequests || {};

  const map = {
    signup_nudge: [
      { label: 'Auth Prompted', value: usage.authPromptedUsers || 0 },
      { label: 'Signed Up', value: usage.signedUp || 0 }
    ],
    activation_nudge: [
      { label: 'Signed Up', value: usage.signedUp || 0 },
      { label: 'Activated', value: usage.activated || 0 },
      { label: 'Activation Rate', value: `${usage.activationRate || 0}%` }
    ],
    repeat_use_nudge: [
      { label: 'Activated', value: usage.activated || 0 },
      { label: 'Repeat Users', value: usage.repeatUsers || 0 },
      { label: 'Repeat Rate', value: `${usage.repeatRate || 0}%` }
    ],
    dormant_reengagement: [
      { label: 'Dormant Users', value: retention.dormantUsers || 0 },
      { label: 'Active 30d', value: retention.active30d || 0 }
    ],
    churn_rescue: [
      { label: 'Churn Risk', value: retention.churnRiskUsers || 0 },
      { label: 'Past Due', value: lifecycle.pastDue || 0 },
      { label: 'Canceled', value: lifecycle.canceled || 0 }
    ],
    reactivation_nudge: [
      { label: 'Canceled', value: lifecycle.canceled || 0 },
      { label: 'Active Paid', value: lifecycle.active || 0 }
    ],
    expansion_prompt: [
      { label: 'Active Paid', value: lifecycle.active || 0 },
      { label: 'Repeat Users', value: usage.repeatUsers || 0 },
      { label: 'Repeat Rate', value: `${usage.repeatRate || 0}%` }
    ],
    pilot_followup: [
      { label: 'Pilot Interest', value: product.pilotInterests || 0 },
      { label: 'Paid Users', value: usage.paidUsers || 0 }
    ],
    support_followup: [
      { label: 'Unanswered', value: support.unanswered || 0 },
      { label: 'Support Total', value: support.total || 0 }
    ],
    community_question_followup: [
      { label: 'Public Questions', value: (product.communitySnapshot && product.communitySnapshot.byFlag && product.communitySnapshot.byFlag.question) || 0 },
      { label: 'Flagged Replies', value: (product.communitySnapshot && product.communitySnapshot.flaggedReplies) || 0 }
    ],
    community_complaint_response: [
      { label: 'Public Complaints', value: (product.communitySnapshot && product.communitySnapshot.byFlag && product.communitySnapshot.byFlag.complaint) || 0 },
      { label: 'Flagged Replies', value: (product.communitySnapshot && product.communitySnapshot.flaggedReplies) || 0 }
    ]
  };

  return map[action.type] || [];
}

function getLatestCompletedCustomerOpsTask(customerOpsState, slug, type) {
  return Object.values((customerOpsState && customerOpsState.actions) || {})
    .filter((task) => task && task.slug === slug && task.status === 'completed' && task.action && task.action.type === type)
    .sort((a, b) => new Date(b.completedAt || b.updatedAt || 0).getTime() - new Date(a.completedAt || a.updatedAt || 0).getTime())[0] || null;
}

function shouldSwitchLifecyclePlaybook(task, product) {
  if (!task || !task.action || !task.action.baselineSnapshot || !task.action.targetMetric) return false;
  const current = buildCurrentLifecycleSnapshot(product);
  const metric = task.action.targetMetric;
  const before = Number(task.action.baselineSnapshot[metric] || 0);
  const after = Number(current[metric] || 0);
  const delta = after - before;
  const invertMetrics = new Set(['pastDue', 'canceled', 'dormantUsers', 'churnRiskUsers']);
  const improved = invertMetrics.has(metric) ? delta < 0 : delta > 0;
  return !improved;
}

function adaptLifecycleAction(action, product, customerOpsState) {
  if (!action || !product || !action.slug) return action;
  const latestTask = getLatestCompletedCustomerOpsTask(customerOpsState, action.slug, action.type);
  if (!shouldSwitchLifecyclePlaybook(latestTask, product)) {
    return {
      ...action,
      strategyNote: `Current lifecycle playbook is ${String(action.type || 'customer_ops').replace(/_/g, ' ')} because it remains the best operating hypothesis for ${product.name}.`
    };
  }

  const usage = product.usage || {};
  const retention = product.retention || {};
  const support = product.supportRequests || {};
  const lifecycle = product.lifecycle || {};

  if (action.type === 'reactivation_nudge') {
    return {
      ...action,
      type: 'churn_rescue',
      priority: 'critical',
      audience: 'paid_at_risk',
      count: Math.max(retention.churnRiskUsers || 0, lifecycle.pastDue || 0, lifecycle.canceled || 0),
      targetMetric: 'churnRiskUsers',
      themeSwitchedFrom: 'reactivation_nudge',
      strategyNote: 'Recent reactivation outreach stalled, so the playbook is shifting to churn rescue to attack the problem through recovery, support, and confidence rebuilding.',
      title: 'Switch to churn-rescue playbook',
      reason: `Recent reactivation outreach did not reduce canceled users for ${product.name}. Switch to a stronger rescue sequence centered on recovery, support, and confidence rebuilding.`,
      recommendation: 'Use a churn-rescue sequence with clearer recovery help, urgency, and direct support instead of repeating the same comeback message.'
    };
  }

  if (action.type === 'expansion_prompt') {
    return {
      ...action,
      type: 'repeat_use_nudge',
      priority: 'high',
      audience: 'activated_not_repeated',
      count: Math.max(usage.activated || 0, lifecycle.active || 0),
      targetMetric: 'repeatUsers',
      themeSwitchedFrom: 'expansion_prompt',
      strategyNote: 'Recent expansion prompting stalled, so the playbook is shifting to repeat-use habit building before asking users to go deeper.',
      title: 'Switch to repeat-use playbook',
      reason: `Recent expansion prompting did not increase active paid usage for ${product.name}. Switch to a deeper repeat-use habit playbook before pushing expansion again.`,
      recommendation: 'Focus on the next best recurring workflow and habit formation instead of another generic expansion prompt.'
    };
  }

  if (action.type === 'churn_rescue' && (support.unanswered || 0) > 0) {
    return {
      ...action,
      type: 'support_followup',
      priority: 'critical',
      audience: 'open_support_threads',
      count: support.unanswered || 0,
      themeSwitchedFrom: 'churn_rescue',
      strategyNote: 'Recent churn-rescue messaging stalled, so the playbook is shifting to direct support-led rescue before retrying retention outreach.',
      title: 'Switch to support-led rescue',
      reason: `The last churn-rescue pass did not improve retention for ${product.name}, and open support demand remains. Switch to direct support follow-up before repeating the same rescue messaging.`,
      recommendation: 'Use a support-led rescue sequence that addresses the concrete blocker directly, then re-attempt retention messaging once friction is reduced.'
    };
  }

  return action;
}

function buildLifecycleActions(products = [], options = {}) {
  const customerOpsState = options.customerOpsState || { actions: {} };
  const actions = [];

  for (const product of products) {
    const portfolio = product.portfolio || null;
    const portfolioAction = portfolio && portfolio.action ? portfolio.action : 'maintain';
    const usage = product.usage || {};
    const retention = product.retention || {};
    const support = product.supportRequests || {};
    const lifecycle = product.lifecycle || {};
    const community = product.communitySnapshot || {};
    const communityFlags = community.byFlag || {};
    const baselineSnapshot = {
      signedUp: usage.signedUp || 0,
      activated: usage.activated || 0,
      repeatUsers: usage.repeatUsers || 0,
      activePaid: lifecycle.active || 0,
      pastDue: lifecycle.pastDue || 0,
      canceled: lifecycle.canceled || 0,
      dormantUsers: retention.dormantUsers || 0,
      churnRiskUsers: retention.churnRiskUsers || 0,
      paidUsers: usage.paidUsers || 0,
      communityFlagged: community.flaggedReplies || 0,
      communityQuestions: communityFlags.question || 0,
      communityComplaints: communityFlags.complaint || 0,
      communityFeatureRequests: communityFlags.feature_request || 0
    };

    if (portfolioAction === 'kill') {
      if ((support.unanswered || 0) >= 1) {
        actions.push({
          slug: product.slug,
          date: product.date,
          productName: product.name,
          type: 'support_followup',
          priority: 'critical',
          audience: 'open_support_threads',
          count: support.unanswered || 0,
          baselineSnapshot,
          title: 'Support users during asset wind-down',
          reason: `Portfolio allocation says kill for ${product.name}, so lifecycle work should stay limited to support and trust-preserving responses.`,
          recommendation: 'Do not run nurture or expansion plays here. Only protect active users and resolve open support issues cleanly.'
        });
      }
      continue;
    }

    if (portfolioAction === 'pause') {
      if ((support.unanswered || 0) >= 1) {
        actions.push({
          slug: product.slug,
          date: product.date,
          productName: product.name,
          type: 'support_followup',
          priority: 'high',
          audience: 'open_support_threads',
          count: support.unanswered || 0,
          baselineSnapshot,
          title: 'Keep paused asset support responsive',
          reason: `Portfolio allocation says pause for ${product.name}, so lifecycle work should stay focused on direct support rather than new nurture or expansion.`,
          recommendation: 'Hold lifecycle growth plays while paused. Keep support responsive and preserve trust.'
        });
      }
      if ((communityFlags.question || 0) >= 3) {
        actions.push({
          slug: product.slug,
          date: product.date,
          productName: product.name,
          type: 'community_question_followup',
          priority: 'high',
          audience: 'public_community_threads',
          count: communityFlags.question || 0,
          targetMetric: 'communityQuestions',
          baselineSnapshot,
          title: 'Clarify paused asset publicly',
          reason: `Portfolio allocation says pause, but public questions are still showing up around ${product.name}.`,
          recommendation: 'Answer repeated public questions, but avoid new reactivation or expansion campaigns while the asset is paused.'
        });
      }
      continue;
    }

    if ((usage.authPromptedUsers || 0) >= 5 && (usage.signedUp || 0) === 0) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'signup_nudge',
        priority: 'high',
        audience: 'auth_prompted_not_signed_up',
        count: usage.authPromptedUsers || 0,
        targetMetric: 'signedUp',
        baselineSnapshot,
        title: 'Nudge prompted visitors to finish signup',
        reason: `${usage.authPromptedUsers} users reached auth prompts but none converted to signup.`,
        recommendation: 'Draft a short signup nudge focused on trust, friction removal, and time-to-value.'
      });
    }

    if ((usage.signedUp || 0) >= 3 && (usage.activationRate || 0) < 40) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'activation_nudge',
        priority: 'high',
        audience: 'signed_up_not_activated',
        count: usage.signedUp || 0,
        targetMetric: 'activated',
        baselineSnapshot,
        title: 'Activate newly signed-up users',
        reason: `${usage.signedUp} users signed up but activation is only ${usage.activationRate || 0}%.`,
        recommendation: 'Send an activation-focused follow-up with a single concrete first success path.'
      });
    }

    if ((usage.activated || 0) >= 2 && (usage.repeatRate || 0) < 35) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'repeat_use_nudge',
        priority: 'medium',
        audience: 'activated_not_repeated',
        count: usage.activated || 0,
        targetMetric: 'repeatUsers',
        baselineSnapshot,
        title: 'Drive second-session usage',
        reason: `${usage.activated} users activated, but repeat usage is only ${usage.repeatRate || 0}%.`,
        recommendation: 'Create a repeat-use follow-up showing the next best use case or workflow habit.'
      });
    }

    if ((retention.dormantUsers || 0) > 0) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'dormant_reengagement',
        priority: retention.dormantUsers >= 5 ? 'high' : 'medium',
        audience: 'dormant_users',
        count: retention.dormantUsers || 0,
        targetMetric: 'dormantUsers',
        baselineSnapshot,
        title: 'Re-engage dormant users',
        reason: `${retention.dormantUsers} users are dormant based on the last 30 days of activity.`,
        recommendation: 'Prepare a concise win-back message with one strong reason to come back now.'
      });
    }

    if ((retention.churnRiskUsers || 0) > 0 || (lifecycle.pastDue || 0) > 0) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'churn_rescue',
        priority: 'critical',
        audience: 'paid_at_risk',
        count: Math.max(retention.churnRiskUsers || 0, lifecycle.pastDue || 0),
        targetMetric: 'churnRiskUsers',
        baselineSnapshot,
        title: 'Rescue at-risk paid users',
        reason: `${Math.max(retention.churnRiskUsers || 0, lifecycle.pastDue || 0)} paid users look at risk from inactivity or billing friction.`,
        recommendation: 'Queue a churn-rescue sequence focused on recovery, confidence, and fast support.'
      });
    }

    if ((lifecycle.canceled || 0) > 0) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'reactivation_nudge',
        priority: 'high',
        audience: 'canceled_paid_users',
        count: lifecycle.canceled || 0,
        targetMetric: 'canceled',
        baselineSnapshot,
        title: 'Reactivate canceled subscribers',
        reason: `${lifecycle.canceled} canceled subscribers could be recovered with a focused reactivation message.`,
        recommendation: 'Queue a reactivation sequence focused on the fastest path back to value and a clear reason to return now.'
      });
    }

    if ((lifecycle.active || 0) >= 3 && (usage.repeatRate || 0) >= 40) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'expansion_prompt',
        priority: 'medium',
        audience: 'healthy_paid_users',
        count: lifecycle.active || 0,
        targetMetric: 'activePaid',
        baselineSnapshot,
        title: 'Expand usage for healthy paid users',
        reason: `${lifecycle.active} active paid users are showing healthy repeat usage and are candidates for deeper adoption.`,
        recommendation: 'Queue an expansion prompt that introduces the next best workflow, habit, or premium use case.'
      });
    }

    if ((product.pilotInterests || 0) > 0 && (!product.revenueSignal || (product.revenueSignal.count || 0) === 0)) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'pilot_followup',
        priority: 'high',
        audience: 'pilot_interest',
        count: product.pilotInterests || 0,
        targetMetric: 'paidUsers',
        baselineSnapshot,
        title: 'Follow up with pilot-interest leads',
        reason: `${product.pilotInterests} leads expressed pilot interest but no paid conversion is attributed yet.`,
        recommendation: 'Prepare a pilot follow-up with clear next steps, timeline, and offer framing.'
      });
    }

    if ((support.unanswered || 0) >= 3) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'support_followup',
        priority: 'high',
        audience: 'open_support_threads',
        count: support.unanswered || 0,
        title: 'Resolve open support demand',
        reason: `${support.unanswered} support requests are still unanswered.`,
        recommendation: 'Queue fast support follow-up and convert repeated support patterns into onboarding/help content.'
      });
    }

    if ((communityFlags.question || 0) >= 3) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'community_question_followup',
        priority: 'high',
        audience: 'public_community_threads',
        count: communityFlags.question || 0,
        targetMetric: 'communityQuestions',
        baselineSnapshot,
        title: 'Answer repeated public product questions',
        reason: `${communityFlags.question} flagged public questions are still surfacing in community replies for ${product.name}.`,
        recommendation: 'Create a public-facing clarification pass: answer the repeated questions, tighten onboarding/help copy, and reduce confusion before scaling.'
      });
    }

    if ((communityFlags.complaint || 0) >= 2) {
      actions.push({
        slug: product.slug,
        date: product.date,
        productName: product.name,
        type: 'community_complaint_response',
        priority: 'high',
        audience: 'public_community_threads',
        count: communityFlags.complaint || 0,
        targetMetric: 'communityComplaints',
        baselineSnapshot,
        title: 'Respond to repeated public complaints',
        reason: `${communityFlags.complaint} flagged public complaints are showing up around ${product.name}.`,
        recommendation: 'Queue a complaint-response playbook that addresses the friction publicly and feeds the repeated problem into product/help fixes.'
      });
    }
  }

  const priorityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
  return actions.map((action) => {
    const product = products.find((item) => item.slug === action.slug);
    const adapted = adaptLifecycleAction(action, product, customerOpsState);
    const portfolio = product && product.portfolio ? product.portfolio : null;
    const rescueAdjusted = portfolio && portfolio.action === 'rescue' && ['expansion_prompt', 'pilot_followup'].includes(adapted.type)
      ? {
          ...adapted,
          priority: 'high',
          strategyNote: 'Portfolio allocation says rescue, so lifecycle work should favor retention and reactivation over expansion.',
          recommendation: 'Favor retention, reactivation, or support recovery before broader expansion or pilot follow-up.'
        }
      : adapted;
    return {
      ...rescueAdjusted,
      kpis: buildLifecycleActionKpis(rescueAdjusted, product)
    };
  }).sort((a, b) => {
    const diff = (priorityOrder[a.priority] ?? 9) - (priorityOrder[b.priority] ?? 9);
    if (diff !== 0) return diff;
    return (b.count || 0) - (a.count || 0);
  });
}

function buildLifecycleDraft(action) {
  const product = action.productName || 'this product';
  const base = {
    channel: 'email',
    subject: '',
    preview: '',
    body: ''
  };

  const drafts = {
    signup_nudge: {
      subject: `Still interested in ${product}?`,
      preview: `Finish signing up to see the fastest path to value.`,
      body: `You were close to signing up for ${product}, but did not finish.\n\nIf the hesitation was around setup time, complexity, or trust, the fastest next step is to create your account and try the core workflow once.\n\nWhat you should expect:\n- a short setup path\n- one clear first outcome\n- no need to learn the whole product up front\n\nIf you want, we can also clarify pricing, rollout timing, or whether ${product} fits your workflow.`
    },
    activation_nudge: {
      subject: `Get your first win with ${product}`,
      preview: `One short step to reach the first useful outcome.`,
      body: `You already signed up for ${product}. The next goal is simple: get to your first successful result as quickly as possible.\n\nSuggested first step:\n- open the product\n- run the main workflow once with a real example from your work\n- note what feels unclear or slow\n\nIf onboarding is the blocker, we should tighten that path. If value is unclear, we should make the first success more obvious.`
    },
    repeat_use_nudge: {
      subject: `A second use case for ${product}`,
      preview: `Turn the first successful session into a repeat habit.`,
      body: `You tried ${product} once. The next milestone is making it useful enough to come back on purpose.\n\nA good follow-up should:\n- show the next best use case\n- reduce the effort needed for a second session\n- help the user build a repeatable workflow, not just a one-time test\n\nWe should frame the message around momentum: “you already got one result, here is how to make it part of your routine.”`
    },
    dormant_reengagement: {
      subject: `Worth another look: ${product}`,
      preview: `A simple reason to come back now.`,
      body: `${product} has dormant users who have not returned recently.\n\nA re-engagement draft should:\n- remind them of the outcome they originally wanted\n- offer one concrete reason to come back now\n- keep the CTA narrow and easy\n\nAvoid generic “we miss you” messaging. Lead with value, speed, and one specific next action.`
    },
    churn_rescue: {
      subject: `Let’s get ${product} working for you again`,
      preview: `Fast help for billing friction, inactivity, or confidence loss.`,
      body: `${product} has paid users who look at risk due to inactivity or billing friction.\n\nA churn-rescue draft should:\n- acknowledge the friction clearly\n- reduce anxiety about the next step\n- offer a fast recovery path\n- make support feel immediate and human\n\nIf the issue is billing, lead with recovery. If the issue is value, lead with a stronger outcome and a simpler path back in.`
    },
    reactivation_nudge: {
      subject: `Ready to come back to ${product}?`,
      preview: `A focused reason to reactivate and pick up where you left off.`,
      body: `${product} has canceled subscribers who may still be recoverable.\n\nA reactivation draft should:\n- remind them of the original outcome they wanted\n- give one strong reason to return now\n- make reactivation feel simple, fast, and low-friction\n- avoid sounding desperate or generic\n\nLead with value recovery, not just billing recovery. The best message is about what becomes easier again once they return.`
    },
    expansion_prompt: {
      subject: `Go deeper with ${product}`,
      preview: `A next-step workflow for users already getting value.`,
      body: `${product} has healthy paid users who are good candidates for deeper adoption.\n\nAn expansion prompt should:\n- introduce the next best workflow or habit\n- connect that workflow to a stronger business outcome\n- feel like a useful suggestion, not a hard sell\n- reinforce that the product can become part of a repeatable routine\n\nThe goal is to expand depth of usage, not just increase clicks.`
    },
    pilot_followup: {
      subject: `Next steps on the ${product} pilot`,
      preview: `Turn pilot interest into a clear yes/no decision.`,
      body: `${product} has leads who expressed pilot interest but have not converted.\n\nA strong pilot follow-up should:\n- restate the pilot outcome clearly\n- set expectations on timing and effort\n- make the next step binary and easy to answer\n\nThe goal is to move from passive interest to a concrete commitment.`
    },
    support_followup: {
      subject: `Following up on your ${product} question`,
      preview: `Close the loop quickly and turn confusion into clarity.`,
      body: `${product} has open support demand.\n\nA support follow-up should:\n- answer the question directly\n- reduce back-and-forth\n- link the answer to the product workflow\n- note repeated confusion that should become onboarding or help content\n\nThe aim is not just to resolve one ticket, but to reduce repeat confusion across users.`
    },
    community_question_followup: {
      channel: 'public_thread',
      subject: `Public clarification for ${product}`,
      preview: `Answer the repeated questions showing up in community replies.`,
      body: `${product} is attracting repeated public questions in community threads.\n\nThis follow-up should:\n- answer the most repeated question plainly\n- reduce ambiguity about how the product works\n- point people to the fastest first success path\n- convert repeated public confusion into onboarding/help improvements\n\nThis is a public clarification playbook, not just a private support email.`,
      publicReply: `Thanks for the question. The shortest answer is: ${product} is built to make the first useful outcome clear and fast, without requiring you to learn the whole product up front.\n\nIf the confusing part is still the first step or expected result, that is a signal we should tighten the onboarding/help flow. We are treating repeated public questions here as product clarity work, not just one-off support.`,
      operatorNotes: [
        'Reply directly in the original thread if possible.',
        'Answer the repeated question first, then link the fastest first-use path.',
        'Feed the repeated confusion back into onboarding/help copy.'
      ]
    },
    community_complaint_response: {
      channel: 'public_thread',
      subject: `Public response plan for ${product}`,
      preview: `Address repeated public complaints and reduce visible friction.`,
      body: `${product} is attracting repeated public complaints in community threads.\n\nThis response should:\n- acknowledge the friction clearly\n- explain the current fix or workaround honestly\n- route the repeated complaint into product/help improvements\n- reduce future public confusion before scaling more traffic\n\nThe goal is to protect trust while turning the complaint pattern into a concrete product improvement loop.`,
      publicReply: `Thanks for calling this out. If ${product} is causing this friction, that is on us to make clearer or fix.\n\nThe immediate goal is to acknowledge the problem directly, explain the current workaround or fix honestly, and reduce the chance that the same confusion keeps showing up in public threads. We are treating repeated complaints here as a product-improvement signal, not just a support message.`,
      operatorNotes: [
        'Acknowledge the complaint directly before explaining anything else.',
        'State the current fix, workaround, or next step honestly.',
        'Turn the complaint pattern into product/help backlog work.'
      ]
    }
  };

  const chosen = drafts[action.type] || {
    subject: `Update from ${product}`,
    preview: `A practical next step based on current customer signals.`,
    body: `This lifecycle action is tied to ${product}.\n\nUse the reason and recommendation below to shape the message:\n- Reason: ${action.reason}\n- Recommendation: ${action.recommendation}`
  };

  return { ...base, ...chosen };
}

function attachLifecycleDrafts(actions = []) {
  return actions.map((action) => ({
    ...action,
    draft: buildLifecycleDraft(action)
  }));
}

module.exports = { buildLifecycleActions, attachLifecycleDrafts, buildLifecycleDraft };
