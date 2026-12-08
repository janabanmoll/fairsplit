import { Router } from 'express';
import { authRequired } from '../middleware/auth.js';
import { workspaceContext } from '../middleware/workspace.js';
import { badRequest } from '../utils/errors.js';
import { isoDate, oneOf } from '../utils/validate.js';
import { getMembers, getExpenses, getSettlements, getGroupForUser } from './helpers.js';
import { computeBalances } from '../services/balances.js';
import { buildGroupAnalytics, getAnalyticsDateRange } from '../../../shared/groupAnalytics.js';

const router = Router();
router.use(authRequired, workspaceContext);

router.get('/groups/:id/analytics', (req, res) => {
  const groupId = Number(req.params.id);
  const group = getGroupForUser(groupId, req);
  const period = oneOf(req.query?.period || 'month', ['day', 'week', 'month', 'quarter', 'year', 'all'], 'Period');
  const startDate = req.query?.start_date ? isoDate(req.query.start_date, 'Start date') : null;
  const endDate = req.query?.end_date ? isoDate(req.query.end_date, 'End date') : null;
  const groupBy = req.query?.group_by ? oneOf(req.query.group_by, ['day', 'week', 'month'], 'Group by') : '';

  const members = getMembers(groupId);
  const expenses = getExpenses(groupId);
  const settlements = getSettlements(groupId);
  const { rangeStart, rangeEnd } = getAnalyticsDateRange(period, startDate, endDate, expenses, settlements);
  if (rangeStart > rangeEnd) throw badRequest('Start date must be on or before end date');

  const analytics = buildGroupAnalytics({
    group,
    myMemberId: group.my_member_id,
    members,
    expenses,
    settlements,
    currentBalances: computeBalances(members, expenses, settlements),
    period,
    rangeStart,
    rangeEnd,
    groupBy,
  });

  res.json({ analytics });
});

export default router;
