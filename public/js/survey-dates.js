export const planningDateKeys = ['certDate', 'phase1Date', 'auditDate'];

export function isCalendarDay(value) {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value) || Number(value.slice(0, 4)) < 1900) return false;
  return new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}

export function localToday(now = new Date()) {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2, '0')).join('-');
}

export function planningDateLimits(survey, today = localToday()) {
  const cert = isCalendarDay(survey.certDate) ? survey.certDate : '';
  const phase1 = isCalendarDay(survey.phase1Date) ? survey.phase1Date : '';
  const audit = isCalendarDay(survey.auditDate) ? survey.auditDate : '';
  const firstBound = [audit, cert].filter(Boolean).sort()[0] || '';
  return {
    certDate: { min: [today, phase1, audit].sort().at(-1), max: '' },
    phase1Date: { min: '1900-01-01', max: firstBound },
    auditDate: { min: phase1 || '1900-01-01', max: cert },
  };
}

export function planningDateIssue(survey, previous = {}, today = localToday()) {
  const changed = key => (survey[key] || '') !== (previous[key] || '');
  const cert = survey.certDate;
  if (changed('certDate') && isCalendarDay(cert) && cert < today) {
    return { key: 'certDate', message: '计划取证日期不能早于今天。' };
  }
  const pairs = [
    ['phase1Date', 'auditDate', '正式审核日期不能早于一阶段审核日期。'],
    ['auditDate', 'certDate', '正式审核日期不能晚于计划取证日期。'],
    ['phase1Date', 'certDate', '一阶段审核日期不能晚于计划取证日期。'],
  ];
  for (const [earlier, later, message] of pairs) {
    if ((changed(earlier) || changed(later)) && isCalendarDay(survey[earlier]) && isCalendarDay(survey[later]) && survey[earlier] > survey[later]) {
      return { key: changed(earlier) ? earlier : later, message };
    }
  }
  return null;
}
