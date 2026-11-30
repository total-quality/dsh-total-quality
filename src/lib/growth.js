'use strict';

const skills = ['8D', '数据分析', '现场工艺', '沟通协调', '标准法规', 'AI应用'];
const lastStage = 6;

function optionalNumber(input, name, min, max, integer = false) {
  if (input === null || input === undefined || input === '') return null;
  if (typeof input !== 'number' || !Number.isFinite(input) ||
      input < min || input > max || integer && !Number.isInteger(input)) {
    throw Object.assign(new Error(name + '须填写 ' + min + '～' + max + (integer ? ' 的整数' : ' 的数字')), { status: 400 });
  }
  return input;
}

function goals(input) {
  return {
    independentWeeks: optionalNumber(input.independentWeeks, '独立上手目标周期', 1, 104, true),
    firstPassTarget: optionalNumber(input.firstPassTarget, '8D 一次通过率目标', 0, 100),
  };
}

function profile(input, dept, previous) {
  const scores = { ...previous.skills };
  for (const skill of skills) {
    const value = optionalNumber(input.skills?.[skill], skill + '评分', 0, 100);
    if (value === null) delete scores[skill];
    else scores[skill] = value;
  }
  return {
    dept,
    seniority: optionalNumber(input.seniority, '司龄', 0, 80),
    growthStage: optionalNumber(input.growthStage, '已完成阶段', 0, lastStage, true),
    skills: scores,
  };
}

function snapshot(rows, dept) {
  const members = rows.map(({ id, name, dept: department, seniority, skills: scores, growthStage, updatedAt }) =>
    ({ id, name, dept: String(department || '').trim(), seniority, skills: scores, growthStage, updatedAt }));
  const team = members.filter((m) => dept && m.dept === dept);
  const isScore = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
  const averages = skills.map((skill) => {
    const values = team.map((m) => m.skills?.[skill]).filter(isScore);
    return { skill, count: values.length, value: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length * 10) / 10 : null };
  });
  const tracked = team.filter(({ growthStage }) => Number.isInteger(growthStage) && growthStage >= 0 && growthStage <= lastStage);
  return { members, dept, headcount: team.length, averages, tracked: tracked.length,
    recentHires: team.filter((m) => isScore(m.seniority) && m.seniority <= 2).length,
    unrecordedSeniority: team.filter((m) => !isScore(m.seniority)).length,
    completed: Array.from({ length: lastStage }, (_, index) => tracked.filter((m) => m.growthStage > index).length) };
}

module.exports = { goals, profile, snapshot };
