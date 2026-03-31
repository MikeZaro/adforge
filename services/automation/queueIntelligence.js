function latestHistoryEntry(history = []) {
  if (!Array.isArray(history) || !history.length) return null;
  return history[history.length - 1];
}

function countRecentMatching(history = [], key, value) {
  if (!Array.isArray(history) || !key) return 0;
  return history.filter((entry) => entry && entry[key] === value).length;
}

function countMatchingActions(state = {}, matcher) {
  const actions = Object.values((state && state.actions) || {});
  return actions.filter((task) => task && matcher(task)).length;
}

function hasOpenQueuedAction(state = {}, matcher) {
  const actions = Object.values((state && state.actions) || {});
  return actions.some((task) => {
    if (!task) return false;
    if (!['queued', 'processing'].includes(task.status)) return false;
    return matcher(task);
  });
}

function shouldQueueGrowthAction(queueState, action) {
  return !hasOpenQueuedAction(queueState, (task) =>
    (task.slug || (task.action && task.action.slug)) === action.slug &&
    (task.actionType || (task.action && task.action.action)) === action.action
  );
}

function shouldQueuePricingAction(queueState, action) {
  return !hasOpenQueuedAction(queueState, (task) =>
    (task.slug || (task.action && task.action.slug)) === action.slug &&
    ((task.action && task.action.band) || task.band) === action.band
  );
}

function shouldQueueCustomerOpsAction(queueState, action) {
  return !hasOpenQueuedAction(queueState, (task) =>
    (task.slug || (task.action && task.action.slug)) === action.slug &&
    (task.type || (task.action && task.action.type)) === action.type
  );
}

function escalateGrowthAction(action, queueState) {
  const history = queueState && queueState.history && action.slug ? (queueState.history[action.slug] || []) : [];
  const repeats = Math.max(
    countRecentMatching(history, 'action', action.action),
    countMatchingActions(queueState, (task) =>
      (task.slug || (task.action && task.action.slug)) === action.slug &&
      (task.actionType || (task.action && task.action.action)) === action.action
    )
  );
  if (repeats < 2) return action;

  return {
    ...action,
    priority: Math.max(Number(action.priority || 0), 98),
    switchedFrom: action.action,
    action: action.action === 'fix_funnel_first' ? 'test' : 'fix_funnel_first',
    strategyNote: `Growth autoclose escalated because ${String(action.action).replace(/_/g, ' ')} has already been queued ${repeats} times without enough visible movement.`,
    recommendation: action.action === 'fix_funnel_first'
      ? 'The funnel-fix playbook keeps repeating. Run a fresh growth test instead of queueing the same funnel repair again.'
      : 'Growth seeding or scaling has repeated without enough movement. Escalate back to funnel repair before repeating distribution.'
  };
}

function escalatePricingAction(action, queueState) {
  const history = queueState && queueState.history && action.slug ? (queueState.history[action.slug] || []) : [];
  const repeats = Math.max(
    countRecentMatching(history, 'band', action.band),
    countMatchingActions(queueState, (task) =>
      (task.slug || (task.action && task.action.slug)) === action.slug &&
      (((task.action && task.action.band) || task.band) === action.band)
    )
  );
  if (repeats < 2) return action;

  return {
    ...action,
    switchedFrom: action.band,
    band: 'hold',
    mode: 'metadata_only',
    strategyNote: `Pricing autoclose escalated because ${String(action.band).replace(/_/g, ' ')} has already been queued ${repeats} times without clear monetization movement.`,
    reasons: [`Repeated pricing recovery without visible monetization movement`, ...(action.reasons || [])].slice(0, 4)
  };
}

function escalateCustomerOpsAction(action, queueState) {
  const history = queueState && queueState.history && action.slug ? (queueState.history[action.slug] || []) : [];
  const repeats = Math.max(
    countRecentMatching(history, 'type', action.type),
    countMatchingActions(queueState, (task) =>
      (task.slug || (task.action && task.action.slug)) === action.slug &&
      (task.type || (task.action && task.action.type)) === action.type
    )
  );
  if (repeats < 2) return action;

  const switchedType = action.type === 'churn_rescue' ? 'support_followup' : 'churn_rescue';
  return {
    ...action,
    themeSwitchedFrom: action.type,
    type: switchedType,
    audience: switchedType === 'support_followup' ? 'open_support_threads' : action.audience,
    strategyNote: `Customer ops autoclose escalated because ${String(action.type).replace(/_/g, ' ')} has already been queued ${repeats} times without enough visible recovery.`,
    recommendation: switchedType === 'support_followup'
      ? 'Switch from generic rescue messaging to direct support-led recovery.'
      : 'Escalate from support-only follow-up to a stronger churn-rescue playbook.'
  };
}

module.exports = {
  latestHistoryEntry,
  shouldQueueGrowthAction,
  shouldQueuePricingAction,
  shouldQueueCustomerOpsAction,
  escalateGrowthAction,
  escalatePricingAction,
  escalateCustomerOpsAction
};
