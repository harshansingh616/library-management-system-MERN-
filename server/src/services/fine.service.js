

const FINE_RULES = {
  graceDays: 1,
  maxFine: 500, 
  
  memberTypeRate: {
    FACULTY: 2,
    RESEARCH_SCHOLAR: 3,
    STUDENT: 5,
  },

  bookTypeMultiplier: {
    NORMAL: 1,
    REFERENCE: 2,
    RARE: 3,
  },
};

function diffDaysCeil(fromDate, toDate) {
  const ms = toDate.getTime() - fromDate.getTime();
  if (ms <= 0) return 0;
  return Math.ceil(ms / (1000 * 60 * 60 * 24));
}

export function computeFineINR({ dueAt, returnedAt, memberType, bookType }) {
  const overdueDaysRaw = diffDaysCeil(new Date(dueAt), new Date(returnedAt));
  const overdueDays = Math.max(0, overdueDaysRaw - FINE_RULES.graceDays);
  if (overdueDays === 0) return { overdueDays: 0, computedAmount: 0 };

  const perDay =
    (FINE_RULES.memberTypeRate[memberType] ?? FINE_RULES.memberTypeRate.STUDENT) *
    (FINE_RULES.bookTypeMultiplier[bookType] ?? 1);

  const computed = overdueDays * perDay;
  const capped = Math.min(computed, FINE_RULES.maxFine);

  return { overdueDays, computedAmount: capped };
}